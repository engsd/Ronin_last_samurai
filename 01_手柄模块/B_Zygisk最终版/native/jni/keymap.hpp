#pragma once
#include <cstdint>
#include <string>
#include <unordered_map>

// 触发模式
enum class BindMode { TAP, HOLD, REPEAT };

// 动作（与 bridge 版保持同名语义）
enum class ActId {
    ATTACK, ATTACK_DOWN, ATTACK_UP, ATTACK_REPEAT_START, ATTACK_REPEAT_STOP,
    DEFEND, DEFEND_DOWN, DEFEND_UP, FEVER, SKILL1, SKILL2
};

struct Binding {
    ActId act;
    BindMode mode;
    int repeat_ms;
};

struct StickCfg {
    float deadzone = 0.35f;
    float nav = 0.6f;
    float scale = 1.0f;
    bool invert_y = true;
};

struct Keymap {
    StickCfg stick;
    std::unordered_map<int, Binding> by_code;   // evdev code -> binding
    std::string device_keyword = "GAMESIR Legion Gaming Controller G7";
};

// 解析 g7_keymap.json；失败返回 false（保留上一次配置）
bool keymap_load(const char *path, Keymap &out);

// 不存在则创建目录并写入默认配置
void keymap_ensure_default(const char *path);

// getevent 事件名 -> evdev code（无法识别返回 -1）
int keymap_code_from_name(const std::string &name);

const char *keymap_default_json();
