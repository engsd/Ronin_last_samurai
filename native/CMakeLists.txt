cmake_minimum_required(VERSION 3.22)
project(roninpad C CXX ASM)

set(CMAKE_C_STANDARD 11)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(SH ${CMAKE_CURRENT_SOURCE_DIR}/third_party/shadowhook/android-inline-hook-2.0.0/shadowhook/src/main/cpp)

file(GLOB SH_SRC
        ${SH}/*.c
        ${SH}/arch/arm64/*.c
        ${SH}/arch/arm64/*.S
        ${SH}/common/*.c
        ${SH}/third_party/*/*.c)

add_library(roninpad SHARED
        jni/ronin_pad.cpp
        jni/keymap.cpp
        ${SH_SRC})

target_include_directories(roninpad PRIVATE
        ${CMAKE_CURRENT_SOURCE_DIR}/jni
        ${SH}
        ${SH}/include
        ${SH}/arch/arm64
        ${SH}/common
        ${SH}/third_party/xdl
        ${SH}/third_party/bsd
        ${SH}/third_party/lss)

target_compile_definitions(roninpad PRIVATE _GNU_SOURCE)

target_compile_options(roninpad PRIVATE
        -O2 -fPIC -pthread
        -Wall -Wextra
        -Wno-unused-function -Wno-unused-variable -Wno-unused-parameter -Wno-missing-field-initializers)

target_link_libraries(roninpad log)

target_link_options(roninpad PRIVATE
        -pthread
        -Wl,-z,max-page-size=16384
        -Wl,--gc-sections)
