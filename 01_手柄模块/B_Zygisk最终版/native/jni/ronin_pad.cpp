// ronin_pad.cpp — 《浪人：末代武士》原生手柄适配 Zygisk 模块
// 参考 docs/项目总结.md 与 ronin_native_pad.js 的验证结论。

#include <jni.h>
#include <android/log.h>
#include <linux/input.h>
#include <sys/epoll.h>
#include <sys/socket.h>
#include <sys/mman.h>
#include <sys/inotify.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <fcntl.h>
#include <unistd.h>
#include <dlfcn.h>
#include <link.h>
#include <poll.h>
#include <signal.h>
#include <errno.h>
#include <time.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cmath>
#include <string>
#include <vector>
#include <deque>
#include <mutex>
#include <atomic>
#include <thread>
#include <unordered_map>
#include <algorithm>

#include "zygisk.hpp"
#include "shadowhook.h"
#include "keymap.hpp"

#define LOG_TAG "RoninPad"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, LOG_TAG, __VA_ARGS__)

static const char *TARGET_PKG = "com.dreamotion.ronin";
static const char *CONFIG_PATH = "/storage/emulated/0/Android/data/com.dreamotion.ronin/files/g7_keymap.json";
static const char *CONFIG_DIR = "/storage/emulated/0/Android/data/com.dreamotion.ronin/files";

// ---------------- 基础 ----------------
static inline int64_t now_ms() {
    struct timespec ts{};
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (int64_t) ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

enum { ACT_STICK = 100 };

struct Ev {
    int act;
    int value;
    float x, y;
    int64_t ts;
};

static std::mutex g_q_mu;
static std::deque<Ev> g_q;

static void push_ev(int act, int value, float x, float y) {
    std::lock_guard<std::mutex> lk(g_q_mu);
    if (g_q.size() > 256) g_q.pop_front();
    g_q.push_back(Ev{act, value, x, y, now_ms()});
}

static bool pop_ev(Ev &e) {
    std::lock_guard<std::mutex> lk(g_q_mu);
    if (g_q.empty()) return false;
    e = g_q.front();
    g_q.pop_front();
    return true;
}

static std::mutex g_km_mu;
static Keymap g_km;

// ---------------- Zygisk 全局 ----------------
static zygisk::Api *g_api = nullptr;
static JNIEnv *g_env = nullptr;
static JavaVM *g_vm = nullptr;
static bool g_target = false;
static int g_companion_sock = -1;
static int g_pad_fd = -1;
static std::atomic<bool> g_running{false};

static JNIEnv *get_env() {
    if (g_env) return g_env;
    JNIEnv *e = nullptr;
    if (g_vm) {
        if (g_vm->GetEnv((void **) &e, JNI_VERSION_1_6) != JNI_OK) {
            if (g_vm->AttachCurrentThread(&e, nullptr) != JNI_OK) return nullptr;
        }
    }
    return e;
}

static std::string jstr(JNIEnv *env, jstring s) {
    if (!env || !s) return "";
    const char *c = env->GetStringUTFChars(s, nullptr);
    std::string r = c ? c : "";
    if (c) env->ReleaseStringUTFChars(s, c);
    return r;
}

// ---------------- fd 透传 ----------------
static int send_fd(int sock, int fd) {
    char buf[1] = {'F'};
    struct iovec iov{buf, 1};
    char cmsgbuf[CMSG_SPACE(sizeof(int))];
    memset(cmsgbuf, 0, sizeof(cmsgbuf));
    struct msghdr msg{};
    msg.msg_iov = &iov;
    msg.msg_iovlen = 1;
    msg.msg_control = cmsgbuf;
    msg.msg_controllen = sizeof(cmsgbuf);
    struct cmsghdr *c = CMSG_FIRSTHDR(&msg);
    c->cmsg_level = SOL_SOCKET;
    c->cmsg_type = SCM_RIGHTS;
    c->cmsg_len = CMSG_LEN(sizeof(int));
    memcpy(CMSG_DATA(c), &fd, sizeof(int));
    return (int) sendmsg(sock, &msg, 0);
}

static int recv_fd(int sock) {
    char buf[1] = {0};
    struct iovec iov{buf, 1};
    char cmsgbuf[CMSG_SPACE(sizeof(int))];
    memset(cmsgbuf, 0, sizeof(cmsgbuf));
    struct msghdr msg{};
    msg.msg_iov = &iov;
    msg.msg_iovlen = 1;
    msg.msg_control = cmsgbuf;
    msg.msg_controllen = sizeof(cmsgbuf);
    ssize_t n = recvmsg(sock, &msg, 0);
    if (n <= 0) return -1;
    struct cmsghdr *c = CMSG_FIRSTHDR(&msg);
    if (!c || c->cmsg_type != SCM_RIGHTS) return -1;
    int fd = -1;
    memcpy(&fd, CMSG_DATA(c), sizeof(int));
    return fd;
}

// 设备是否真的像一个手柄：同时具备 BTN_SOUTH(A) 与 BTN_START
static bool has_gamepad_keys(int fd) {
    unsigned long keys[(KEY_MAX / (8 * sizeof(unsigned long))) + 2];
    memset(keys, 0, sizeof(keys));
    if (ioctl(fd, EVIOCGBIT(EV_KEY, sizeof(keys)), keys) < 0) return false;
    const unsigned long bits = 8 * sizeof(unsigned long);
    auto has = [&](int code) -> bool {
        return (keys[code / bits] >> (code % bits)) & 1UL;
    };
    return has(BTN_SOUTH) && has(BTN_START);
}

static bool name_is_pad(const char *n) {
    static const char *kws[] = {"GAMESIR", "GameSir", "Legion", "Xbox", "XInput",
                                "DualSense", "DualShock", "Wireless Controller",
                                "8BitDo", "Gamepad", "JOYSTICK", "Joystick"};
    for (size_t i = 0; i < sizeof(kws) / sizeof(kws[0]); i++)
        if (strstr(n, kws[i])) return true;
    return false;
}

// 两段式：名字命中优先；否则退回"具备手柄按键"的第一个设备
static int open_gamepad() {
    int cand = -1;
    char seen[384] = {0};
    for (int i = 0; i < 32; i++) {
        char p[32];
        snprintf(p, sizeof(p), "/dev/input/event%d", i);
        int fd = open(p, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
        if (fd < 0) continue;
        char name[256] = {0};
        if (ioctl(fd, EVIOCGNAME(sizeof(name) - 1), name) < 0) { close(fd); continue; }
        bool pad = has_gamepad_keys(fd);
        if (pad) {
            size_t used = strlen(seen);
            if (used < sizeof(seen) - 1)
                snprintf(seen + used, sizeof(seen) - used, " [%d:%s]", i, name);
        }
        if (pad && name_is_pad(name)) {
            LOGI("companion pick %s (%s)", p, name);
            if (cand >= 0) close(cand);
            return fd;
        }
        if (pad && cand < 0) { cand = fd; continue; }
        close(fd);
    }
    if (cand >= 0) { LOGI("companion fallback gamepad%s", seen); return cand; }
    LOGI("companion no gamepad; pads found:%s", seen[0] ? seen : " (none)");
    return -1;
}

// 在 root 侧把 evdev 事件泵进 pipe。
// 不能让 App 直接持有 /dev/input/eventX 的 fd：SELinux 的 file_receive 检查
// 会拒绕 zygote / untrusted_app 读 input_device（实测 avc denied { read }）。
// 手柄拔出后不关 pipe，继续等新设备，这样热插拔不需要重连。
static void pump_pad(int pad, int out) {
    uint8_t buf[sizeof(struct input_event) * 16];
    for (;;) {
        if (pad < 0) {
            for (int i = 0; i < 120; i++) {
                pad = open_gamepad();
                if (pad >= 0) { LOGI("companion: pad reattached fd=%d", pad); break; }
                usleep(500 * 1000);
            }
            if (pad < 0) { LOGI("companion: no pad for 60s, stop streaming"); return; }
        }
        struct pollfd pfd;
        pfd.fd = pad;
        pfd.events = POLLIN;
        pfd.revents = 0;
        int pr = poll(&pfd, 1, 1000);
        if (pr < 0) {
            if (errno == EINTR) continue;
            LOGI("companion: poll err=%d", errno);
            close(pad); pad = -1; continue;
        }
        if (pr == 0) continue;
        if (pfd.revents & (POLLHUP | POLLERR | POLLNVAL)) {
            LOGI("companion: pad unplugged");
            close(pad); pad = -1; continue;
        }
        ssize_t rd = read(pad, buf, sizeof(buf));
        if (rd <= 0) {
            if (rd < 0 && (errno == EINTR || errno == EAGAIN)) continue;
            LOGI("companion: pad read err=%d", errno);
            close(pad); pad = -1; continue;
        }
        size_t cnt = (size_t) rd / sizeof(struct input_event);
        for (size_t k = 0; k < cnt; k++) {
            // 单条写入：小于 PIPE_BUF，保证原子不拆包
            ssize_t w = write(out, buf + k * sizeof(struct input_event), sizeof(struct input_event));
            if (w != (ssize_t) sizeof(struct input_event)) {
                LOGI("companion: pipe write failed err=%d, client gone", errno);
                return;
            }
        }
    }
}

static void companion_handler(int client) {
    signal(SIGPIPE, SIG_IGN);   // App 死了写 pipe 会 EPIPE，不能让 companion 被信号杀掉
    for (;;) {
        char req;
        ssize_t n = recv(client, &req, 1, 0);
        if (n <= 0) break;
        int pad = open_gamepad();
        char st = pad >= 0 ? 1 : 0;
        if (send(client, &st, 1, 0) != 1) {
            if (pad >= 0) close(pad);
            break;
        }
        if (pad < 0) continue;
        int pp[2] = {-1, -1};
        if (pipe(pp) != 0) {
            LOGI("companion: pipe err=%d", errno);
            close(pad);
            continue;
        }
        if (send_fd(client, pp[0]) <= 0) {
            LOGI("companion: send_fd failed err=%d", errno);
            close(pp[0]); close(pp[1]); close(pad);
            break;
        }
        close(pp[0]);
        LOGI("companion: streaming events into pipe");
        pump_pad(pad, pp[1]);
        close(pp[1]);
        if (pad >= 0) close(pad);
    }
    close(client);
}

REGISTER_ZYGISK_COMPANION(companion_handler);

static int companion_get_fd() {
    if (g_companion_sock < 0) return -1;
    char r = 'R';
    if (send(g_companion_sock, &r, 1, 0) != 1) return -1;
    char st = 0;
    if (recv(g_companion_sock, &st, 1, MSG_WAITALL) != 1) return -1;
    if (!st) return -1;
    return recv_fd(g_companion_sock);
}

// ---------------- il2cpp API ----------------
typedef void Il2CppDomain;
typedef void Il2CppAssembly;
typedef void Il2CppImage;
typedef void Il2CppClass;
typedef void Il2CppObject;
typedef void Il2CppType;
typedef void MethodInfo;
typedef void FieldInfo;

typedef Il2CppDomain *(*fn_domain_get)();
typedef Il2CppClass *(*fn_thread_attach)(Il2CppDomain *);
typedef const void **(*fn_domain_get_assemblies)(const Il2CppDomain *, size_t *);
typedef Il2CppImage *(*fn_assembly_get_image)(const Il2CppAssembly *);
typedef const char *(*fn_image_get_name)(Il2CppImage *);
typedef Il2CppImage *(*fn_class_get_image)(Il2CppClass *);
typedef Il2CppClass *(*fn_class_from_name)(Il2CppImage *, const char *, const char *);
typedef void (*fn_class_init)(Il2CppClass *);
typedef const char *(*fn_class_get_name)(Il2CppClass *);
typedef Il2CppClass *(*fn_class_get_parent)(Il2CppClass *);
typedef FieldInfo *(*fn_class_get_fields)(Il2CppClass *, void **);
typedef const char *(*fn_field_get_name)(FieldInfo *);
typedef int (*fn_field_get_offset)(FieldInfo *);
typedef Il2CppType *(*fn_field_get_type)(FieldInfo *);
typedef Il2CppClass *(*fn_class_from_type)(Il2CppType *);
typedef Il2CppType *(*fn_class_get_type)(Il2CppClass *);
typedef Il2CppObject *(*fn_type_get_object)(Il2CppType *);
typedef Il2CppObject *(*fn_object_new)(Il2CppClass *);
typedef Il2CppClass *(*fn_object_get_class)(Il2CppObject *);
typedef uint32_t (*fn_gchandle_new)(Il2CppObject *, bool);
typedef void (*fn_wbarrier)(Il2CppObject *, void **, Il2CppObject *);
typedef MethodInfo *(*fn_class_get_method_from_name)(Il2CppClass *, const char *, int);

static void *g_libil2cpp = nullptr;
static fn_domain_get g_domain_get = nullptr;
static fn_thread_attach g_thread_attach = nullptr;
static fn_domain_get_assemblies g_domain_get_assemblies = nullptr;
static fn_assembly_get_image g_assembly_get_image = nullptr;
static fn_image_get_name g_image_get_name = nullptr;
static fn_class_from_name g_class_from_name = nullptr;
static fn_class_init g_class_init = nullptr;
static fn_class_get_name g_class_get_name = nullptr;
static fn_class_get_fields g_class_get_fields = nullptr;
static fn_field_get_name g_field_get_name = nullptr;
static fn_field_get_offset g_field_get_offset = nullptr;
static fn_field_get_type g_field_get_type = nullptr;
static fn_class_from_type g_class_from_type = nullptr;
static fn_class_get_type g_class_get_type = nullptr;
static fn_type_get_object g_type_get_object = nullptr;
static fn_object_new g_object_new = nullptr;
static fn_object_get_class g_object_get_class = nullptr;
static fn_gchandle_new g_gchandle_new = nullptr;
static fn_wbarrier g_wbarrier = nullptr;
static fn_class_get_method_from_name g_class_get_method_from_name = nullptr;

static Il2CppDomain *g_domain = nullptr;
static Il2CppImage *g_img_cs = nullptr;
static Il2CppImage *g_img_core = nullptr;
static Il2CppImage *g_img_ext = nullptr;

static Il2CppClass *g_cls_pih = nullptr;
static Il2CppClass *g_cls_ac = nullptr;
static Il2CppClass *g_cls_lm = nullptr;
static Il2CppClass *g_cls_homeui = nullptr;
static Il2CppClass *g_cls_lobbyui = nullptr;
static Il2CppClass *g_cls_winebutton = nullptr;
static Il2CppClass *g_cls_uilabel = nullptr;
static Il2CppClass *g_cls_component = nullptr;
static Il2CppClass *g_cls_gameobject = nullptr;
static Il2CppClass *g_cls_transform = nullptr;
static Il2CppClass *g_cls_object = nullptr;

static Il2CppObject *g_t_winebutton = nullptr;
static Il2CppObject *g_t_uilabel = nullptr;
static uint32_t g_t_winebutton_handle = 0;
static uint32_t g_t_uilabel_handle = 0;

static void *g_pih_update = nullptr;
static void *g_lm_update = nullptr;
static void *g_lm_top = nullptr;
static void *g_fn_atk_down = nullptr;
static void *g_fn_atk_up = nullptr;
static void *g_fn_def_down = nullptr;
static void *g_fn_def_up = nullptr;
static void *g_fn_fever = nullptr;
static void *g_fn_heavy = nullptr;
static void *g_fn_dash = nullptr;
static void *g_fn_startbattle = nullptr;
static void *g_wb_click = nullptr;
static void *g_uilabel_text = nullptr;
static void *g_comp_go = nullptr;
static void *g_comp_tr = nullptr;
static void *g_tr_childcount = nullptr;
static void *g_tr_getchild = nullptr;
static void *g_tr_setscale = nullptr;
static void *g_go_getcomp = nullptr;
static void *g_go_active = nullptr;
static void *g_obj_name = nullptr;

static int g_action_off = -1;
static int g_movenget_off = -1;
static int g_mtabs_off = -1;

static void *g_pih_orig = nullptr;
static void *g_lm_orig = nullptr;

// ---------------- 工具 ----------------
static Il2CppImage *image_by_name(const char *want) {
    size_t n = 0;
    const void **asms = g_domain_get_assemblies(g_domain, &n);
    if (!asms) return nullptr;
    for (size_t i = 0; i < n; i++) {
        Il2CppImage *im = g_assembly_get_image(asms[i]);
        if (!im) continue;
        const char *nm = g_image_get_name(im);
        if (nm && strcmp(nm, want) == 0) return im;
    }
    return nullptr;
}

static Il2CppClass *get_class(Il2CppImage *img, const char *ns, const char *name) {
    if (!img) return nullptr;
    Il2CppClass *k = g_class_from_name(img, ns, name);
    if (k && g_class_init) g_class_init(k);
    return k;
}

static void *method_addr(Il2CppClass *k, const char *name, int argc) {
    if (!k) return nullptr;
    MethodInfo *mi = g_class_get_method_from_name(k, name, argc);
    if (!mi) return nullptr;
    return *(void **) mi;
}

static FieldInfo *find_field(Il2CppClass *k, const char *name) {
    if (!k) return nullptr;
    void *it = nullptr;
    FieldInfo *f;
    while ((f = g_class_get_fields(k, &it)) != nullptr) {
        const char *n = g_field_get_name(f);
        if (n && strcmp(n, name) == 0) return f;
    }
    return nullptr;
}

static Il2CppObject *type_object(Il2CppClass *k) {
    if (!k) return nullptr;
    Il2CppType *t = g_class_get_type(k);
    return t ? g_type_get_object(t) : nullptr;
}

static void append_utf8(std::string &out, unsigned cp) {
    if (cp < 0x80) out += (char) cp;
    else if (cp < 0x800) {
        out += (char) (0xC0 | (cp >> 6));
        out += (char) (0x80 | (cp & 0x3F));
    } else {
        out += (char) (0xE0 | (cp >> 12));
        out += (char) (0x80 | ((cp >> 6) & 0x3F));
        out += (char) (0x80 | (cp & 0x3F));
    }
}

static std::string il2cpp_str(void *s) {
    if (!s) return "";
    int len = *(int *) ((char *) s + 0x10);
    if (len < 0 || len > 4096) return "";
    const char16_t *ch = (const char16_t *) ((char *) s + 0x14);
    std::string out;
    out.reserve((size_t) len);
    for (int i = 0; i < len; i++) append_utf8(out, ch[i]);
    return out;
}

static std::u16string il2cpp_u16(void *s) {
    if (!s) return {};
    int len = *(int *) ((char *) s + 0x10);
    if (len < 0 || len > 4096) return {};
    return std::u16string((const char16_t *) ((char *) s + 0x14), (size_t) len);
}

static bool is_confirm_label(const std::u16string &s) {
    static const char16_t *keys[] = {u"确认", u"確定", u"确定", u"关闭", u"回归", u"返回", u"继续"};
    for (auto k : keys) if (s.find(k) != std::u16string::npos) return true;
    return s == u"OK" || s == u"Ok" || s == u"ok";
}

static bool is_battle_label(const std::u16string &s) {
    return s.find(u"战斗") != std::u16string::npos;
}

// ---------------- resolve ----------------
// 用 dl_iterate_phdr 拿 il2cpp 的绝对路径 + 句柄。
// 不能依赖 dlopen("libil2cpp.so")：本 .so 是 Zygisk 注入的，不属于任何 linker
// namespace，按 so 名查找会落到默认 namespace 而找不到 App 的 lib 目录。
static void *g_il2cpp_base = nullptr;
static uintptr_t g_text_lo = 0, g_text_hi = 0;   // libil2cpp 可执行段范围（校验 RVA）
static void *g_bases[4];                          // 内存中 libil2cpp 的所有副本基址
static int g_base_n = 0;

static int phdr_collect_cb(struct dl_phdr_info *info, size_t, void *) {
    if (!info->dlpi_name || !info->dlpi_name[0]) return 0;
    if (!strstr(info->dlpi_name, "libil2cpp.so")) return 0;
    for (int i = 0; i < g_base_n; i++)
        if (g_bases[i] == (void *) info->dlpi_addr) return 0;         // 去重
    uintptr_t lo = 0, hi = 0;
    for (int i = 0; i < info->dlpi_phnum; i++) {
        const ElfW(Phdr) *ph = &info->dlpi_phdr[i];
        if (ph->p_type != PT_LOAD || !(ph->p_flags & PF_X)) continue;
        uintptr_t l = (uintptr_t) info->dlpi_addr + ph->p_vaddr;
        uintptr_t h = l + ph->p_memsz;
        if (!lo || l < lo) lo = l;
        if (h > hi) hi = h;
    }
    if (!lo) return 0;                                                // 没可执行段的不算
    if (g_base_n < 4) g_bases[g_base_n++] = (void *) info->dlpi_addr;
    if (!g_il2cpp_base) { g_il2cpp_base = (void *) info->dlpi_addr; g_text_lo = lo; g_text_hi = hi; }
    LOGI("libil2cpp copy #%d base=%p text=[%p,%p)", g_base_n, (void *) info->dlpi_addr,
         (void *) lo, (void *) hi);
    return 0;
}

// 只检测 libil2cpp 是否已映射 + 收集 base。绝不 dlopen（dlopen 会在本模块的
// linker namespace 里映射出第二份未初始化的副本，dlsym 拿到的就是那份的死符号）。
static bool wait_libil2cpp() {
    for (int i = 0; i < 600; i++) {
        g_base_n = 0;
        g_il2cpp_base = nullptr;
        g_text_lo = g_text_hi = 0;
        dl_iterate_phdr(phdr_collect_cb, nullptr);
        if (g_base_n > 0) return true;
        usleep(200 * 1000);
    }
    return false;
}

// 读 s_domain（il2cpp_domain_get 第一步检查的指针）：非空才说明这份副本真的跑起来了
static void *copy_s_domain(void *base) {
    if (!base) return nullptr;
    return *(void **) ((char *) base + 0x42e0238);
}

static void *pick_runtime_base(void *hint) {
    if (hint && copy_s_domain(hint)) return hint;
    for (int i = 0; i < g_base_n; i++)
        if (copy_s_domain(g_bases[i])) return g_bases[i];
    return nullptr;
}


static bool bind_syms(void *base) {
    // 全部走 base + 静态偏移（llvm-readelf --dyn-syms libil2cpp.so 提取），
    // 不 dlopen / 不 dlsym —— 避免第二份未初始化副本。
    if (!base) return false;
#define BIND_RVA(var, rva) var = (decltype(var)) ((char *) base + (rva))
    BIND_RVA(g_domain_get, 0x1b014e8);
    BIND_RVA(g_thread_attach, 0x1b01944);
    BIND_RVA(g_domain_get_assemblies, 0x1b014f4);
    BIND_RVA(g_assembly_get_image, 0x1b00fec);
    BIND_RVA(g_image_get_name, 0x1b01bc0);
    BIND_RVA(g_class_from_name, 0x1b01024);
    BIND_RVA(g_class_init, 0x1b01910);                     // il2cpp_runtime_class_init
    BIND_RVA(g_class_get_name, 0x1b01050);
    BIND_RVA(g_class_get_fields, 0x1b01030);
    BIND_RVA(g_field_get_name, 0x1b016a0);
    BIND_RVA(g_field_get_offset, 0x1b016c0);
    BIND_RVA(g_field_get_type, 0x1b016c4);
    BIND_RVA(g_class_from_type, 0x1b0101c);                // il2cpp_class_from_il2cpp_type
    BIND_RVA(g_class_get_type, 0x1b010cc);
    BIND_RVA(g_type_get_object, 0x1b01998);
    BIND_RVA(g_object_new, 0x1b018c4);
    BIND_RVA(g_object_get_class, 0x1b018b8);
    BIND_RVA(g_gchandle_new, 0x1b01760);
    BIND_RVA(g_wbarrier, 0x1b017c4);
    BIND_RVA(g_class_get_method_from_name, 0x1b0104c);
#undef BIND_RVA
    LOGI("bind_syms by rva ok, base=%p", base);
    return true;
}

static bool resolve_all() {
    g_domain = g_domain_get();
    if (!g_domain) return false;
    g_thread_attach(g_domain);

    g_img_cs = image_by_name("Assembly-CSharp.dll");
    g_img_core = image_by_name("UnityEngine.CoreModule.dll");
    g_img_ext = image_by_name("Externals.dll");
    if (!g_img_cs || !g_img_core) { LOGE("images missing cs=%p core=%p", g_img_cs, g_img_core); return false; }

    g_cls_pih = get_class(g_img_cs, "Kengo", "PlayerInputHandler");
    g_cls_ac = get_class(g_img_cs, "Kengo", "ActionController");
    g_cls_lm = get_class(g_img_cs, "LmgLib", "LUILayerManager");
    g_cls_homeui = get_class(g_img_cs, "Kengo", "HomeUI");
    g_cls_lobbyui = get_class(g_img_cs, "Kengo", "LobbyUI");
    g_cls_winebutton = get_class(g_img_cs, "Wine", "WineButton");
    g_cls_uilabel = get_class(g_img_ext, "", "UILabel");
    g_cls_component = get_class(g_img_core, "UnityEngine", "Component");
    g_cls_gameobject = get_class(g_img_core, "UnityEngine", "GameObject");
    g_cls_transform = get_class(g_img_core, "UnityEngine", "Transform");
    g_cls_object = get_class(g_img_core, "UnityEngine", "Object");

    if (!g_cls_pih || !g_cls_ac || !g_cls_lm || !g_cls_winebutton) {
        LOGE("game classes missing pih=%p ac=%p lm=%p wb=%p", g_cls_pih, g_cls_ac, g_cls_lm, g_cls_winebutton);
        return false;
    }

    g_pih_update = method_addr(g_cls_pih, "Update", 1);
    g_fn_atk_down = method_addr(g_cls_pih, "OnAtkDown", 0);
    g_fn_atk_up = method_addr(g_cls_pih, "OnAtkUp", 0);
    g_fn_def_down = method_addr(g_cls_pih, "OnDefDown", 0);
    g_fn_def_up = method_addr(g_cls_pih, "OnDefUp", 0);
    g_fn_fever = method_addr(g_cls_pih, "OnFeverInput", 1);
    g_fn_heavy = method_addr(g_cls_ac, "StartHeavyAttack", 0);
    g_fn_dash = method_addr(g_cls_ac, "StartDashAttack", 0);
    g_lm_update = method_addr(g_cls_lm, "Update", 0);
    g_lm_top = method_addr(g_cls_lm, "get_TopLayer", 0);
    g_fn_startbattle = method_addr(g_cls_homeui, "StartBattle", 0);
    g_wb_click = method_addr(g_cls_winebutton, "ProcessClick", 0);

    g_comp_go = method_addr(g_cls_component, "get_gameObject", 0);
    g_comp_tr = method_addr(g_cls_component, "get_transform", 0);
    g_tr_childcount = method_addr(g_cls_transform, "get_childCount", 0);
    g_tr_getchild = method_addr(g_cls_transform, "GetChild", 1);
    g_tr_setscale = method_addr(g_cls_transform, "set_localScale", 1);
    g_go_getcomp = method_addr(g_cls_gameobject, "GetComponent", 1);
    g_go_active = method_addr(g_cls_gameobject, "get_activeInHierarchy", 0);
    g_obj_name = method_addr(g_cls_object, "get_name", 0);
    g_uilabel_text = g_cls_uilabel ? method_addr(g_cls_uilabel, "get_text", 0) : nullptr;

    g_t_winebutton = type_object(g_cls_winebutton);
    g_t_uilabel = type_object(g_cls_uilabel);
    // 必须钉住：System.Type 是托管对象，不 rooting 会被 GC 回收，
    // 之后拿裸指针当 Type 传给 GetComponent 会读到已释放内存
    if (g_t_winebutton) g_t_winebutton_handle = g_gchandle_new(g_t_winebutton, true);
    if (g_t_uilabel) g_t_uilabel_handle = g_gchandle_new(g_t_uilabel, true);
    LOGI("type handles wb=%u label=%u", g_t_winebutton_handle, g_t_uilabel_handle);

    if (FieldInfo *f = find_field(g_cls_pih, "mAction")) g_action_off = g_field_get_offset(f);
    if (FieldInfo *f = find_field(g_cls_pih, "mDefenseMoveGetter")) g_movenget_off = g_field_get_offset(f);
    if (FieldInfo *f = find_field(g_cls_lobbyui, "mTabs")) g_mtabs_off = g_field_get_offset(f);

    LOGI("resolved pih_update=%p lm_update=%p top=%p startbattle=%p click=%p",
         g_pih_update, g_lm_update, g_lm_top, g_fn_startbattle, g_wb_click);
    return g_pih_update && g_lm_update;
}

// ---------------- fake delegate ----------------
static void *g_move_tramp = nullptr;
static uint8_t *g_move_buf = nullptr;
static void *g_delegate_obj = nullptr;
static uint32_t g_delegate_handle = 0;

static void *alloc_exec(const void *data, size_t n) {
    void *p = mmap(nullptr, 4096, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (p != MAP_FAILED) {
        memcpy(p, data, n);
        __builtin___clear_cache((char *) p, (char *) p + n);
        return p;
    }
    p = mmap(nullptr, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (p == MAP_FAILED) return nullptr;
    memcpy(p, data, n);
    if (mprotect(p, 4096, PROT_READ | PROT_EXEC) != 0) { munmap(p, 4096); return nullptr; }
    __builtin___clear_cache((char *) p, (char *) p + n);
    return p;
}

static void build_delegate() {
    if (!g_cls_pih || g_movenget_off < 0) return;
    FieldInfo *f = find_field(g_cls_pih, "mDefenseMoveGetter");
    if (!f) return;
    Il2CppType *t = g_field_get_type(f);
    Il2CppClass *fk = g_class_from_type(t);
    if (!fk) return;
    if (g_class_init) g_class_init(fk);

    const uint32_t ins[8] = {
        0xF9400806, // ldr x6,[x0,#16]
        0x910004C6, // add x6,x6,#1
        0xF9000806, // str x6,[x0,#16]
        0xF9400005, // ldr x5,[x0]
        0xF9400406, // ldr x6,[x0,#8]
        0xAA0503E0, // mov x0,x5
        0xAA0603E1, // mov x1,x6
        0xD65F03C0  // ret
    };
    g_move_tramp = alloc_exec(ins, sizeof(ins));
    if (!g_move_tramp) { LOGE("tramp mmap failed"); return; }

    g_move_buf = (uint8_t *) mmap(nullptr, 4096, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (g_move_buf == MAP_FAILED) { g_move_buf = nullptr; return; }
    memset(g_move_buf, 0, 32);

    Il2CppObject *obj = g_object_new(fk);
    if (!obj) { LOGE("delegate object_new failed"); return; }
    *(void **) ((char *) obj + 0x18) = g_move_tramp;   // method_ptr
    *(void **) ((char *) obj + 0x28) = nullptr;        // method
    *(void **) ((char *) obj + 0x40) = g_move_buf;     // target
    g_delegate_obj = obj;
    g_delegate_handle = g_gchandle_new(obj, true);
    LOGI("delegate built tramp=%p buf=%p obj=%p handle=%u", g_move_tramp, g_move_buf, obj, g_delegate_handle);
}

static void install_delegate(void *self) {
    if (!g_delegate_obj || g_movenget_off < 0 || !self) return;
    void **field = (void **) ((char *) self + g_movenget_off);
    if (*field != g_delegate_obj) {
        g_wbarrier((Il2CppObject *) self, field, (Il2CppObject *) g_delegate_obj);
        if (*field != g_delegate_obj) *field = g_delegate_obj;
    }
}

static void set_move(bool active, float x, float y) {
    if (!g_move_buf) return;
    if (active) {
        float scale = 1.0f;
        bool inv = true;
        {
            std::lock_guard<std::mutex> lk(g_km_mu);
            scale = g_km.stick.scale;
            inv = g_km.stick.invert_y;
        }
        g_move_buf[0] = 1;
        *(float *) (g_move_buf + 4) = x * scale;
        *(float *) (g_move_buf + 8) = inv ? -y * scale : y * scale;
    } else {
        g_move_buf[0] = 0;
    }
}

// ---------------- 输入线程 ----------------
static float g_padx = 0, g_pady = 0;
static int g_hatx = 0, g_haty = 0;
static int g_last_qx = 0, g_last_qy = 0;

static void handle_input_event(const struct input_event &ie) {
    if (ie.type == EV_KEY) {
        if (ie.value == 2) return;
        bool down = ie.value != 0;
        Binding b{ActId::ATTACK, BindMode::TAP, 100};
        bool has = false;
        {
            std::lock_guard<std::mutex> lk(g_km_mu);
            auto it = g_km.by_code.find(ie.code);
            if (it != g_km.by_code.end()) { b = it->second; has = true; }
        }
        if (!has) return;
        switch (b.mode) {
            case BindMode::TAP:
                if (down) push_ev((int) b.act, 1, 0, 0);
                break;
            case BindMode::HOLD: {
                int a = (int) b.act;
                if (b.act == ActId::DEFEND) a = down ? (int) ActId::DEFEND_DOWN : (int) ActId::DEFEND_UP;
                push_ev(a, down ? 1 : 0, 0, 0);
                break;
            }
            case BindMode::REPEAT: {
                int a = down ? (int) ActId::ATTACK_REPEAT_START : (int) ActId::ATTACK_REPEAT_STOP;
                push_ev(a, down ? b.repeat_ms : 0, 0, 0);
                break;
            }
        }
        return;
    }
    if (ie.type == EV_ABS) {
        switch (ie.code) {
            case ABS_X: g_padx = (float) ie.value; break;
            case ABS_Y: g_pady = (float) ie.value; break;
            case ABS_HAT0X: g_hatx = ie.value; break;
            case ABS_HAT0Y: g_haty = ie.value; break;
            default: return;
        }
        float ex, ey;
        if (g_hatx || g_haty) { ex = (float) g_hatx; ey = (float) g_haty; }
        else { ex = g_padx / 127.0f; ey = g_pady / 127.0f; }
        if (ex > 1) ex = 1; if (ex < -1) ex = -1;
        if (ey > 1) ey = 1; if (ey < -1) ey = -1;
        int qx = (int) lroundf(ex * 10.0f), qy = (int) lroundf(ey * 10.0f);
        if (qx != g_last_qx || qy != g_last_qy) {
            g_last_qx = qx; g_last_qy = qy;
            push_ev(ACT_STICK, 0, qx / 10.0f, qy / 10.0f);
        }
    }
}

// pipe 里的字节可能被拆分，需要攒够一个 input_event 再处理
static uint8_t g_evbuf[4096];
static size_t g_evn = 0;

static void feed_events(const uint8_t *data, size_t len) {
    if (g_evn + len > sizeof(g_evbuf)) g_evn = 0;
    memcpy(g_evbuf + g_evn, data, len);
    g_evn += len;
    size_t off = 0;
    while (g_evn - off >= sizeof(struct input_event)) {
        struct input_event ie;
        memcpy(&ie, g_evbuf + off, sizeof(ie));
        handle_input_event(ie);
        off += sizeof(ie);
    }
    if (off) {
        memmove(g_evbuf, g_evbuf + off, g_evn - off);
        g_evn -= off;
    }
}

static void input_thread() {
    int fails = 0;
    // 起线程前先丢弃 pipe 里积压的陈旧事件（init 期间没人读）
    if (g_pad_fd >= 0) {
        fcntl(g_pad_fd, F_SETFL, O_NONBLOCK);
        uint8_t junk[2048];
        int drained = 0;
        while (read(g_pad_fd, junk, sizeof(junk)) > 0) drained++;
        if (drained) LOGI("input: drained %d stale chunks", drained);
    }
    while (g_running.load()) {
        if (g_pad_fd < 0) {
            g_pad_fd = companion_get_fd();
            if (g_pad_fd < 0) {
                if (++fails >= 3) {
                    LOGE("input: companion unreachable after specialization, give up");
                    return;
                }
                usleep(1000 * 1000);
                continue;
            }
            fails = 0;
            g_evn = 0;
            fcntl(g_pad_fd, F_SETFL, O_NONBLOCK);
            LOGI("input pipe fd=%d", g_pad_fd);
        }
        int ep = epoll_create1(EPOLL_CLOEXEC);
        if (ep < 0) { close(g_pad_fd); g_pad_fd = -1; usleep(1000 * 1000); continue; }
        struct epoll_event ev{};
        ev.events = EPOLLIN;
        ev.data.fd = g_pad_fd;
        epoll_ctl(ep, EPOLL_CTL_ADD, g_pad_fd, &ev);

        bool dead = false;
        while (!dead && g_running.load()) {
            struct epoll_event evs[4];
            int n = epoll_wait(ep, evs, 4, 1000);
            if (n < 0) { if (errno == EINTR) continue; dead = true; break; }
            for (int i = 0; i < n; i++) {
                if (evs[i].events & EPOLLHUP) { LOGI("input pipe closed"); dead = true; break; }
                if (evs[i].events & EPOLLERR) { LOGE("input pipe error"); dead = true; break; }
                if (evs[i].events & EPOLLIN) {
                    uint8_t rbuf[2048];
                    ssize_t rd = read(g_pad_fd, rbuf, sizeof(rbuf));
                    if (rd > 0) feed_events(rbuf, (size_t) rd);
                    else if (rd == 0) { LOGI("input pipe eof"); dead = true; break; }
                    else if (errno != EAGAIN && errno != EINTR) {
                        LOGE("input read err=%d", errno);
                        dead = true; break;
                    }
                }
            }
        }
        close(ep);
        if (g_pad_fd >= 0) { close(g_pad_fd); g_pad_fd = -1; }
        if (dead) { usleep(500 * 1000); }
    }
}

// ---------------- 战斗 / UI 状态 ----------------
static std::atomic<int64_t> g_last_player_update{0};
static std::atomic<bool> g_ui_mode{false};
static std::atomic<bool> g_home_active{false};
static std::atomic<bool> g_is_popup{false};
static void *g_homeui = nullptr;
static int g_ui_index = 0;
static int g_ui_nav_dir = 0;

static bool g_def_key = false;
static bool g_def_stick = false;
static bool g_def_active = false;

static std::atomic<bool> g_repeat{false};
static int g_repeat_ms = 100;
static int64_t g_repeat_last = 0;

static void reconcile_defense(void *self) {
    if (!self) return;
    bool want = g_def_key || g_def_stick;
    if (want && !g_def_active) {
        if (g_fn_def_down) ((void (*)(void *)) g_fn_def_down)(self);
        g_def_active = true;
    } else if (!want && g_def_active) {
        if (g_fn_def_up) ((void (*)(void *)) g_fn_def_up)(self);
        g_def_active = false;
    }
}

static void call_attack(void *self) {
    if (!self) return;
    if (g_fn_atk_down) ((void (*)(void *)) g_fn_atk_down)(self);
    if (g_fn_atk_up) ((void (*)(void *)) g_fn_atk_up)(self);
}

static void call_skill(void *self) {
    // SKILL_1 = heavy, SKILL_2 = dash, 需要 mAction
    if (!self || g_action_off < 0 || !g_cls_ac) return;
    void *ac = *(void **) ((char *) self + g_action_off);
    if (!ac) return;
    Il2CppClass *k = g_object_get_class((Il2CppObject *) ac);
    if (!k) return;
    const char *cn = g_class_get_name(k);
    if (!cn || strcmp(cn, "ActionController") != 0) return;
    // 由 drain 传入具体动作
}

static void drain_battle(void *self) {
    Ev e;
    while (pop_ev(e)) {
        if (now_ms() - e.ts > 1500) continue;
        switch (e.act) {
            case (int) ActId::ATTACK: call_attack(self); break;
            case (int) ActId::ATTACK_DOWN: if (g_fn_atk_down) ((void (*)(void *)) g_fn_atk_down)(self); break;
            case (int) ActId::ATTACK_UP: if (g_fn_atk_up) ((void (*)(void *)) g_fn_atk_up)(self); break;
            case (int) ActId::DEFEND_DOWN: g_def_key = true; reconcile_defense(self); break;
            case (int) ActId::DEFEND_UP: g_def_key = false; reconcile_defense(self); break;
            case (int) ActId::FEVER: if (g_fn_fever) ((void (*)(void *, int)) g_fn_fever)(self, 1); break;
            case (int) ActId::SKILL1: {
                if (!self || g_action_off < 0 || !g_fn_heavy) break;
                void *ac = *(void **) ((char *) self + g_action_off);
                if (!ac) break;
                Il2CppClass *k = g_object_get_class((Il2CppObject *) ac);
                const char *cn = k ? g_class_get_name(k) : nullptr;
                if (cn && strcmp(cn, "ActionController") == 0) ((void (*)(void *)) g_fn_heavy)(ac);
                break;
            }
            case (int) ActId::SKILL2: {
                if (!self || g_action_off < 0 || !g_fn_dash) break;
                void *ac = *(void **) ((char *) self + g_action_off);
                if (!ac) break;
                Il2CppClass *k = g_object_get_class((Il2CppObject *) ac);
                const char *cn = k ? g_class_get_name(k) : nullptr;
                if (cn && strcmp(cn, "ActionController") == 0) ((void (*)(void *)) g_fn_dash)(ac);
                break;
            }
            case (int) ActId::ATTACK_REPEAT_START:
                g_repeat_ms = e.value > 0 ? e.value : 100;
                g_repeat_last = 0;
                g_repeat = true;
                break;
            case (int) ActId::ATTACK_REPEAT_STOP: g_repeat = false; break;
            case ACT_STICK: {
                float mag = sqrtf(e.x * e.x + e.y * e.y);
                float dz = 0.35f;
                { std::lock_guard<std::mutex> lk(g_km_mu); dz = g_km.stick.deadzone; }
                bool active = mag > dz;
                set_move(active, e.x, e.y);
                g_def_stick = active;
                reconcile_defense(self);
                break;
            }
            default: break;
        }
    }
}

static void tick_repeat(void *self) {
    if (!g_repeat.load() || g_ui_mode.load()) return;
    int64_t now = now_ms();
    if (now - g_repeat_last >= g_repeat_ms) {
        g_repeat_last = now;
        call_attack(self);
    }
}

// ---------------- UI 扫描 ----------------
struct Btn {
    void *wb;
    void *tr;
    std::string parent;
    std::string name;
    std::u16string label;
};

static std::u16string find_label(void *tr, int depth) {
    if (!tr || depth > 4 || !g_t_uilabel) return {};
    void *go = ((void *(*)(void *)) g_comp_go)(tr);
    if (go && g_go_getcomp) {
        void *lb = ((void *(*)(void *, void *)) g_go_getcomp)(go, g_t_uilabel);
        if (lb) {
            void *s = ((void *(*)(void *)) g_uilabel_text)(lb);
            auto u = il2cpp_u16(s);
            if (!u.empty()) return u;
        }
    }
    int cc = ((int (*)(void *)) g_tr_childcount)(tr);
    for (int i = 0; i < cc; i++) {
        void *ch = ((void *(*)(void *, int)) g_tr_getchild)(tr, i);
        auto r = find_label(ch, depth + 1);
        if (!r.empty()) return r;
    }
    return {};
}

static void walk_buttons(void *tr, int depth, const std::string &parent,
                         std::vector<Btn> &out, int &budget, bool want_label) {
    if (!tr || depth > 8 || budget <= 0) return;
    budget--;
    void *go = ((void *(*)(void *)) g_comp_go)(tr);
    if (!go) return;
    std::string name = il2cpp_str(((void *(*)(void *)) g_obj_name)(go));
    int inH = ((int (*)(void *)) g_go_active)(go);
    void *wb = ((void *(*)(void *, void *)) g_go_getcomp)(go, g_t_winebutton);
    if (wb && inH == 1 && name != "Modal") {
        uint8_t en = *(uint8_t *) ((char *) wb + 0x90);
        if (en) {
            Btn b;
            b.wb = wb;
            b.tr = tr;
            b.parent = parent;
            b.name = name;
            if (want_label) b.label = find_label(tr, 0);
            out.push_back(std::move(b));
        }
    }
    int cc = ((int (*)(void *)) g_tr_childcount)(tr);
    for (int i = 0; i < cc && budget > 0; i++) {
        void *ch = ((void *(*)(void *, int)) g_tr_getchild)(tr, i);
        walk_buttons(ch, depth + 1, name, out, budget, want_label);
    }
}

static void apply_scale(std::vector<Btn> &focus, int idx) {
    if (!g_tr_setscale) return;
    for (size_t i = 0; i < focus.size(); i++) {
        float s = ((int) i == idx) ? 1.12f : 1.0f;
        ((void (*)(void *, float, float, float)) g_tr_setscale)(focus[i].tr, s, s, 1.0f);
    }
}

static void do_ui(void *lm, int nav, bool conf, bool start, bool battle) {
    if (!lm || !g_lm_top) return;
    void *top = ((void *(*)(void *)) g_lm_top)(lm);
    if (!top) return;
    std::vector<Btn> all;
    int budget = 1500;
    walk_buttons(((void *(*)(void *)) g_comp_tr)(top), 0, "", all, budget, true);
    Il2CppClass *tk = g_object_get_class((Il2CppObject *) top);
    std::string tc = tk && g_class_get_name(tk) ? g_class_get_name(tk) : "";
    bool is_main = (tc == "LobbyUI" || tc == "HomeUI");

    std::vector<Btn> focus;
    if (is_main) focus = all;
    else {
        std::unordered_map<std::string, std::vector<Btn>> groups;
        for (auto &b : all) groups[b.parent].push_back(b);
        size_t best = 0;
        std::vector<Btn> *bp = nullptr;
        for (auto &kv : groups) if (kv.second.size() > best) { best = kv.second.size(); bp = &kv.second; }
        if (bp && best >= 2) focus = *bp; else focus = all;
    }
    if (focus.empty()) return;

    if (nav) {
        int n = (int) focus.size();
        g_ui_index = (g_ui_index + nav + n) % n;
        apply_scale(focus, g_ui_index);
    }
    if (conf) {
        bool clicked = false;
        if (g_is_popup.load()) {
            for (auto &b : all) {
                if (is_confirm_label(b.label)) {
                    if (g_wb_click) ((void (*)(void *)) g_wb_click)(b.wb);
                    clicked = true;
                    break;
                }
            }
        }
        if (!clicked) {
            int idx = g_ui_index % (int) focus.size();
            if (g_wb_click) ((void (*)(void *)) g_wb_click)(focus[idx].wb);
        }
    }
    if (start) {
        if (g_homeui && g_fn_startbattle) ((void (*)(void *)) g_fn_startbattle)(g_homeui);
    } else if (battle) {
        for (auto &b : all) {
            if (is_battle_label(b.label)) {
                if (g_wb_click) ((void (*)(void *)) g_wb_click)(b.wb);
                break;
            }
        }
    }
}

static void *find_homeui(void *lm) {
    if (!lm || g_mtabs_off < 0) return nullptr;
    void *list = *(void **) ((char *) lm + g_mtabs_off);
    if (!list) return nullptr;
    void *items = *(void **) ((char *) list + 0x10);
    int size = *(int *) ((char *) list + 0x18);
    if (!items || size <= 0 || size > 128) return nullptr;
    for (int i = 0; i < size; i++) {
        void *el = *(void **) ((char *) items + 0x20 + (size_t) i * sizeof(void *));
        if (!el) continue;
        Il2CppClass *k = g_object_get_class((Il2CppObject *) el);
        const char *cn = k ? g_class_get_name(k) : nullptr;
        if (cn && strcmp(cn, "HomeUI") == 0) return el;
    }
    return nullptr;
}

static bool is_active(void *obj) {
    if (!obj || !g_comp_go || !g_go_active) return false;
    void *go = ((void *(*)(void *)) g_comp_go)(obj);
    return go && ((int (*)(void *)) g_go_active)(go) == 1;
}

static void update_ui_mode(void *lm) {
    if (!lm || !g_lm_top) { g_ui_mode = false; g_home_active = false; return; }
    void *top = ((void *(*)(void *)) g_lm_top)(lm);
    if (!top) { g_ui_mode = false; g_home_active = false; return; }
    Il2CppClass *k = g_object_get_class((Il2CppObject *) top);
    std::string name = k && g_class_get_name(k) ? g_class_get_name(k) : "";

    bool home = false;
    if (name == "HomeUI") { g_homeui = top; home = true; }
    else if (name == "LobbyUI") {
        void *h = find_homeui(top);
        if (h) { g_homeui = h; home = is_active(h); }
    }
    g_home_active = home;
    bool is_popup = name.find("Popup") != std::string::npos;
    g_is_popup = is_popup;
    bool in_battle = (now_ms() - g_last_player_update.load()) < 300;
    g_ui_mode = !home && (is_popup || !in_battle);
}

static void drain_ui(void *lm) {
    Ev e;
    int nav = 0;
    bool conf = false, start = false, battle = false;
    while (pop_ev(e)) {
        if (now_ms() - e.ts > 1500) continue;
        if (e.act == ACT_STICK) {
            float thr = 0.6f;
            { std::lock_guard<std::mutex> lk(g_km_mu); thr = g_km.stick.nav; }
            int d = 0;
            if (e.x <= -thr) d = -1;
            else if (e.x >= thr) d = 1;
            else if (e.y <= -thr) d = -2;
            else if (e.y >= thr) d = 2;
            if (d != g_ui_nav_dir) {
                g_ui_nav_dir = d;
                if (d) nav = d < 0 ? -1 : 1;
            }
        } else if (e.act == (int) ActId::DEFEND_DOWN) {
            conf = true;
        } else if (e.act == (int) ActId::ATTACK) {
            if (g_home_active.load()) start = true; else battle = true;
        }
    }
    if (nav || conf || start || battle) do_ui(lm, nav, conf, start, battle);
}

// ---------------- hooks ----------------
// 关键：所有 il2cpp API 调用都必须发生在 Unity 主线程（这两个钩子内），
// 后台 init 线程只做 dlsym / 挂钩，绝不调用任何 il2cpp_* 导出函数。
static std::atomic<int> g_init_state{0};   // 0=未做 1=进行中 2=完成 -1=失败
static std::atomic<void *> g_hook_base{nullptr};   // 触发钩子的那份副本基址

static void resolve_once_on_main() {
    if (g_init_state.load() != 0) return;
    int expect = 0;
    if (!g_init_state.compare_exchange_strong(expect, 1)) return;
    int64_t t = now_ms();

    // 选对副本：优先"触发钩子的那份"，其次任一 s_domain 非空的副本
    void *base = pick_runtime_base(g_hook_base.load());
    if (!base) {
        LOGE("no initialized libil2cpp copy found (s_domain all null), stay passive");
        g_init_state = -1;
        return;
    }
    if (!bind_syms(base)) { g_init_state = -1; return; }
    bool ok = resolve_all();
    if (ok) {
        build_delegate();
        g_init_state = 2;
        LOGI("main-thread resolve OK (%lld ms) pih=%p lm=%p", (long long) (now_ms() - t),
             g_pih_update, g_lm_update);
    } else {
        g_init_state = -1;
        LOGE("main-thread resolve FAILED, stay passive (%lld ms)", (long long) (now_ms() - t));
    }
}

static void pih_update_hook(void *self, float dt) {
    if (g_init_state.load() != 2) {
        resolve_once_on_main();
        if (g_pih_orig) ((void (*)(void *, float)) g_pih_orig)(self, dt);   // 未就绪：只透传
        return;
    }
    g_last_player_update = now_ms();
    install_delegate(self);
    if (g_pih_orig) ((void (*)(void *, float)) g_pih_orig)(self, dt);
    if (!g_ui_mode.load() && !g_home_active.load()) drain_battle(self);
    tick_repeat(self);
}

static void lm_update_hook(void *self) {
    if (g_init_state.load() != 2) {
        resolve_once_on_main();
        if (g_lm_orig) ((void (*)(void *)) g_lm_orig)(self);
        return;
    }
    update_ui_mode(self);
    if (g_lm_orig) ((void (*)(void *)) g_lm_orig)(self);
    if (g_ui_mode.load() || g_home_active.load()) drain_ui(self);
}

// ---------------- inotify ----------------
static void inotify_thread() {
    int fd = inotify_init1(IN_CLOEXEC);
    if (fd < 0) return;
    int wd = inotify_add_watch(fd, CONFIG_DIR, IN_CLOSE_WRITE | IN_MOVED_TO | IN_MODIFY);
    if (wd < 0) { close(fd); return; }
    char buf[4096];
    while (g_running.load()) {
        int n = (int) read(fd, buf, sizeof(buf));
        if (n <= 0) { if (errno == EINTR) continue; break; }
        for (int off = 0; off < n;) {
            struct inotify_event *ev = (struct inotify_event *) (buf + off);
            if (ev->len > 0 && strstr(ev->name, "g7_keymap.json")) {
                Keymap km;
                if (keymap_load(CONFIG_PATH, km)) {
                    std::lock_guard<std::mutex> lk(g_km_mu);
                    g_km = std::move(km);
                    LOGI("keymap reloaded");
                }
            }
            off += (int) (sizeof(struct inotify_event) + ev->len);
        }
    }
    close(fd);
}

// ---------------- init ----------------
// il2cpp 运行时未初始化时，il2cpp_thread_attach / il2cpp_domain_get 会空指针崩溃。
// 所以先 hook il2cpp_init，等它真正跑完再去碰任何 il2cpp API。
static std::atomic<bool> g_runtime_ready{false};
static void *g_il2cpp_init_orig = nullptr;
static void *g_il2cpp_init_addr = nullptr;

static void *g_il2cpp_init16_orig = nullptr;

static int il2cpp_init_hook(const char *domain_name) {
    int r = -1;
    if (g_il2cpp_init_orig) r = ((int (*)(const char *)) g_il2cpp_init_orig)(domain_name);
    LOGI("il2cpp_init returned %d", r);
    g_runtime_ready = true;
    return r;
}

// Unity 6 的 Android 运行时实际调用的是 UTF-16 版本
static int il2cpp_init16_hook(const uint16_t *domain_name) {
    int r = -1;
    if (g_il2cpp_init16_orig) r = ((int (*)(const uint16_t *)) g_il2cpp_init16_orig)(domain_name);
    LOGI("il2cpp_init_utf16 returned %d", r);
    g_runtime_ready = true;
    return r;
}

static void init_thread() {
    if (g_pad_fd < 0 && g_companion_sock >= 0) {
        g_pad_fd = companion_get_fd();
        if (g_pad_fd >= 0 && g_api) g_api->exemptFd(g_pad_fd);
    }
    if (!wait_libil2cpp()) { LOGE("libil2cpp not mapped"); return; }
    LOGI("libil2cpp copies=%d  #1.base=%p s_domain=%p  #2.base=%p s_domain=%p",
         g_base_n, g_bases[0], copy_s_domain(g_bases[0]),
         g_base_n > 1 ? g_bases[1] : nullptr, g_base_n > 1 ? copy_s_domain(g_bases[1]) : nullptr);

    int err = shadowhook_init(SHADOWHOOK_MODE_UNIQUE, false);
    LOGI("shadowhook_init err=%d base=%p text=[%p,%p)", err, g_il2cpp_base,
         (void *) g_text_lo, (void *) g_text_hi);

    // 等 3 秒让 il2cpp/Unity 走完自己的加载，然后按 RVA 挂两个主线程每帧入口。
    // 这里不调用任何 il2cpp_* 函数（后台线程没有 Unity TLS 上下文）。
    usleep(3 * 1000 * 1000);

    struct { const char *name; uintptr_t rva; void *fn; void **orig; } T[2] = {
        {"PlayerInputHandler.Update", 0x1d3eff8, (void *) pih_update_hook, &g_pih_orig},
        {"LUILayerManager.Update",    0x1eadf20, (void *) lm_update_hook, &g_lm_orig},
    };
    int hooked = 0;
    for (int c = 0; c < g_base_n; c++) {
        for (int i = 0; i < 2; i++) {
            uintptr_t addr = (uintptr_t) g_bases[c] + T[i].rva;
            if (addr < g_text_lo || addr >= g_text_hi) {
                LOGE("rva %s 0x%lx out of text, skip", T[i].name, (unsigned long) T[i].rva);
                continue;
            }
            if (shadowhook_hook_func_addr((void *) addr, T[i].fn, T[i].orig)) {
                hooked++;
                g_hook_base.store(g_bases[c]);
                LOGI("hook %s @%p OK (copy#%d) orig=%p", T[i].name, (void *) addr, c + 1, *T[i].orig);
            } else {
                LOGE("hook %s @%p FAILED err=%d", T[i].name, (void *) addr, shadowhook_get_errno());
            }
        }
    }
    LOGI("hooks installed=%d  resolve deferred to Unity main thread", hooked);

    keymap_ensure_default(CONFIG_PATH);
    {
        Keymap km;
        if (keymap_load(CONFIG_PATH, km)) {
            std::lock_guard<std::mutex> lk(g_km_mu);
            g_km = std::move(km);
            LOGI("keymap loaded bindings=%zu", g_km.by_code.size());
        } else LOGE("keymap load failed");
    }
    std::thread(inotify_thread).detach();

    g_running = true;
    std::thread(input_thread).detach();
    LOGI("init done");
}

// ---------------- Zygisk 模块 ----------------
class RoninModule : public zygisk::ModuleBase {
public:
    void onLoad(zygisk::Api *api, JNIEnv *env) override {
        g_api = api;
        g_env = env;
        if (env) env->GetJavaVM(&g_vm);
    }

    void preAppSpecialize(zygisk::AppSpecializeArgs *args) override {
        JNIEnv *env = get_env();
        std::string pkg = env ? jstr(env, args->nice_name) : "";
        if (pkg != TARGET_PKG) {
            g_target = false;
            if (g_api) g_api->setOption(zygisk::Option::DLCLOSE_MODULE_LIBRARY);
            return;
        }
        g_target = true;
        LOGI("preAppSpecialize pkg=%s", pkg.c_str());
        if (g_api) {
            int sock = g_api->connectCompanion();
            if (sock >= 0) {
                g_companion_sock = sock;
                g_api->exemptFd(sock);
                int fd = companion_get_fd();
                if (fd >= 0) {
                    g_pad_fd = fd;
                    g_api->exemptFd(fd);
                    LOGI("got pad fd=%d", fd);
                } else {
                    LOGE("companion no gamepad");
                }
            } else {
                LOGE("connectCompanion failed");
            }
        }
    }

    void postAppSpecialize(const zygisk::AppSpecializeArgs *) override {
        if (!g_target) {
            if (g_api) g_api->setOption(zygisk::Option::DLCLOSE_MODULE_LIBRARY);
            return;
        }
        std::thread(init_thread).detach();
        LOGI("postAppSpecialize: init thread started");
    }
};

REGISTER_ZYGISK_MODULE(RoninModule);
