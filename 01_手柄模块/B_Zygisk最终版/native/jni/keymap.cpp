#include "keymap.hpp"

#include <linux/input.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>
#include <fcntl.h>
#include <cstdio>
#include <cstring>
#include <cstdlib>
#include <cctype>
#include <vector>
#include <utility>

namespace {

struct JVal {
    enum T { NUL, BOOL, NUM, STR, ARR, OBJ } t = NUL;
    bool b = false;
    double num = 0;
    std::string str;
    std::vector<JVal> arr;
    std::vector<std::pair<std::string, JVal>> obj;

    const JVal *get(const char *k) const {
        for (auto &p : obj) if (p.first == k) return &p.second;
        return nullptr;
    }
};

void append_utf8(std::string &out, unsigned cp) {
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

struct Parser {
    const char *s;
    const char *e;

    void ws() { while (s < e && (*s == ' ' || *s == '\n' || *s == '\r' || *s == '\t')) s++; }
    bool lit(const char *x) {
        size_t n = strlen(x);
        if (s + n <= e && memcmp(s, x, n) == 0) { s += n; return true; }
        return false;
    }
    bool parse_str(std::string &out) {
        if (s >= e || *s != '"') return false;
        s++; out.clear();
        while (s < e) {
            char c = *s++;
            if (c == '"') return true;
            if (c == '\\') {
                if (s >= e) return false;
                char x = *s++;
                switch (x) {
                    case '"': out += '"'; break;
                    case '\\': out += '\\'; break;
                    case '/': out += '/'; break;
                    case 'n': out += '\n'; break;
                    case 't': out += '\t'; break;
                    case 'r': out += '\r'; break;
                    case 'b': out += '\b'; break;
                    case 'f': out += '\f'; break;
                    case 'u': {
                        if (s + 4 > e) return false;
                        unsigned v = 0;
                        for (int i = 0; i < 4; i++) {
                            char h = *s++;
                            int d;
                            if (h >= '0' && h <= '9') d = h - '0';
                            else if (h >= 'a' && h <= 'f') d = h - 'a' + 10;
                            else if (h >= 'A' && h <= 'F') d = h - 'A' + 10;
                            else return false;
                            v = (v << 4) | (unsigned) d;
                        }
                        append_utf8(out, v);
                        break;
                    }
                    default: out += x; break;
                }
            } else out += c;
        }
        return false;
    }
    bool parse(JVal &v) {
        ws();
        if (s >= e) return false;
        char c = *s;
        if (c == '{') {
            s++; v.t = JVal::OBJ; ws();
            if (s < e && *s == '}') { s++; return true; }
            for (;;) {
                ws();
                if (s >= e || *s != '"') return false;
                std::string k;
                if (!parse_str(k)) return false;
                ws();
                if (s >= e || *s != ':') return false;
                s++;
                JVal cv;
                if (!parse(cv)) return false;
                v.obj.emplace_back(std::move(k), std::move(cv));
                ws();
                if (s < e && *s == ',') { s++; continue; }
                if (s < e && *s == '}') { s++; return true; }
                return false;
            }
        }
        if (c == '[') {
            s++; v.t = JVal::ARR; ws();
            if (s < e && *s == ']') { s++; return true; }
            for (;;) {
                JVal cv;
                if (!parse(cv)) return false;
                v.arr.push_back(std::move(cv));
                ws();
                if (s < e && *s == ',') { s++; continue; }
                if (s < e && *s == ']') { s++; return true; }
                return false;
            }
        }
        if (c == '"') { v.t = JVal::STR; return parse_str(v.str); }
        if (lit("true")) { v.t = JVal::BOOL; v.b = true; return true; }
        if (lit("false")) { v.t = JVal::BOOL; v.b = false; return true; }
        if (lit("null")) { v.t = JVal::NUL; return true; }
        char *end = nullptr;
        double d = strtod(s, &end);
        if (end == s) return false;
        s = end; v.t = JVal::NUM; v.num = d;
        return true;
    }
};

static std::string lower(std::string x) {
    for (auto &c : x) c = (char) tolower((unsigned char) c);
    return x;
}

static bool read_file(const char *path, std::string &out) {
    FILE *f = fopen(path, "rb");
    if (!f) return false;
    fseek(f, 0, SEEK_END);
    long n = ftell(f);
    fseek(f, 0, SEEK_SET);
    if (n < 0) { fclose(f); return false; }
    out.resize((size_t) n);
    size_t rd = n ? fread(&out[0], 1, (size_t) n, f) : 0;
    fclose(f);
    out.resize(rd);
    return true;
}

static void mkdir_p(const std::string &dir) {
    std::string cur;
    for (size_t i = 0; i < dir.size(); i++) {
        cur += dir[i];
        if (dir[i] == '/' && cur.size() > 1) mkdir(cur.c_str(), 0755);
    }
    mkdir(dir.c_str(), 0755);
}

} // namespace

int keymap_code_from_name(const std::string &name) {
    // 主动作键
    if (name == "BTN_SOUTH" || name == "BTN_GAMEPAD" || name == "BTN_A") return BTN_SOUTH;
    if (name == "BTN_EAST" || name == "BTN_B") return BTN_EAST;
    if (name == "BTN_C") return BTN_C;
    if (name == "BTN_NORTH" || name == "BTN_X") return BTN_NORTH;
    if (name == "BTN_WEST" || name == "BTN_Y") return BTN_WEST;
    if (name == "BTN_Z") return BTN_Z;
    if (name == "BTN_TL" || name == "BTN_L1") return BTN_TL;
    if (name == "BTN_TR" || name == "BTN_R1") return BTN_TR;
    if (name == "BTN_TL2" || name == "BTN_L2") return BTN_TL2;
    if (name == "BTN_TR2" || name == "BTN_R2") return BTN_TR2;
    if (name == "BTN_SELECT") return BTN_SELECT;
    if (name == "BTN_START") return BTN_START;
    if (name == "BTN_MODE") return BTN_MODE;
    if (name == "BTN_THUMBL" || name == "BTN_THUMB" || name == "BTN_L3") return BTN_THUMBL;
    if (name == "BTN_THUMBR" || name == "BTN_THUMB2" || name == "BTN_R3") return BTN_THUMBR;
    return -1;
}

static bool map_action(const std::string &act, ActId &out) {
    if (act == "ATTACK") { out = ActId::ATTACK; return true; }
    if (act == "DEFEND") { out = ActId::DEFEND; return true; }
    if (act == "FEVER" || act == "ULTIMATE") { out = ActId::FEVER; return true; }
    if (act == "SKILL_1" || act == "SKILL1") { out = ActId::SKILL1; return true; }
    if (act == "SKILL_2" || act == "SKILL2") { out = ActId::SKILL2; return true; }
    return false;
}

bool keymap_load(const char *path, Keymap &out) {
    std::string text;
    if (!read_file(path, text)) return false;
    Parser p{text.c_str(), text.c_str() + text.size()};
    JVal root;
    if (!p.parse(root) || root.t != JVal::OBJ) return false;

    Keymap km; // 解析成功后再替换，避免半成品覆盖
    if (auto *st = root.get("stick")) {
        if (auto *v = st->get("deadzone")) if (v->t == JVal::NUM) km.stick.deadzone = (float) v->num;
        if (auto *v = st->get("nav_threshold")) if (v->t == JVal::NUM) km.stick.nav = (float) v->num;
        if (auto *v = st->get("move_scale")) if (v->t == JVal::NUM) km.stick.scale = (float) v->num;
        if (auto *v = st->get("invert_y")) if (v->t == JVal::BOOL) km.stick.invert_y = v->b;
    }
    if (auto *v = root.get("device_keyword")) if (v->t == JVal::STR && !v->str.empty()) km.device_keyword = v->str;

    if (auto *b = root.get("bindings"); b && b->t == JVal::OBJ) {
        for (auto &kv : b->obj) {
            int code = keymap_code_from_name(kv.first);
            if (code < 0) continue;
            const JVal &bv = kv.second;
            if (bv.t != JVal::OBJ) continue;
            auto *av = bv.get("action");
            if (!av || av->t != JVal::STR) continue;
            ActId act;
            if (!map_action(av->str, act)) continue;
            BindMode mode = BindMode::TAP;
            if (auto *mv = bv.get("mode"); mv && mv->t == JVal::STR) {
                auto m = lower(mv->str);
                if (m == "hold") mode = BindMode::HOLD;
                else if (m == "repeat") mode = BindMode::REPEAT;
            }
            int rep = 100;
            if (auto *rv = bv.get("repeat_ms"); rv && rv->t == JVal::NUM) rep = (int) rv->num;
            km.by_code[code] = Binding{act, mode, rep};
        }
    }
    if (km.by_code.empty()) return false;
    out = std::move(km);
    return true;
}

void keymap_ensure_default(const char *path) {
    if (access(path, F_OK) == 0) return;
    std::string p(path);
    auto pos = p.find_last_of('/');
    if (pos != std::string::npos) mkdir_p(p.substr(0, pos));
    FILE *f = fopen(path, "wb");
    if (!f) return;
    const char *js = keymap_default_json();
    fwrite(js, 1, strlen(js), f);
    fclose(f);
    chmod(path, 0666);
}

const char *keymap_default_json() {
    return R"JSON({
  "device_keyword": "GAMESIR Legion Gaming Controller G7",
  "gadget_port": 27099,
  "stick": { "deadzone": 0.35, "nav_threshold": 0.6, "invert_y": true, "move_scale": 1.0 },
  "bindings": {
    "BTN_GAMEPAD": { "action": "DEFEND", "mode": "HOLD", "desc": "A-防御/一闪；UI=确认/关闭/回归" },
    "BTN_NORTH":   { "action": "ATTACK", "mode": "TAP", "desc": "X-普攻(单发)；主界面=战斗" },
    "BTN_WEST":    { "action": "FEVER", "mode": "TAP", "desc": "Y-奥义" },
    "BTN_EAST":    { "action": "ATTACK", "mode": "TAP", "desc": "B-普攻(备用)" },
    "BTN_TL":      { "action": "SKILL_1", "mode": "TAP", "desc": "LB-重击" },
    "BTN_TR":      { "action": "DEFEND", "mode": "HOLD", "desc": "RB-格挡" },
    "BTN_TL2":     { "action": "SKILL_1", "mode": "TAP", "desc": "LT-重击" },
    "BTN_TR2":     { "action": "ATTACK", "mode": "REPEAT", "repeat_ms": 100, "desc": "RT-连点普攻" }
  }
})JSON";
}
