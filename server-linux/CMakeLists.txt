cmake_minimum_required(VERSION 3.16)
project(sqrctl_webserver LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# The SQRCTL core + render (same sources as the main build). The C API is what
# the bridge uses; the control engine runs render=0 (audio is local to clients).
set(SQRCTL_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/..)
set(SQRCTL_CORE_SOURCES
  ${SQRCTL_ROOT}/src/c_api.cpp
  ${SQRCTL_ROOT}/src/engine.cpp
  ${SQRCTL_ROOT}/src/model.cpp
  ${SQRCTL_ROOT}/src/compiler.cpp
  ${SQRCTL_ROOT}/src/preset.cpp
  ${SQRCTL_ROOT}/src/render.cpp
  ${SQRCTL_ROOT}/src/plan_codec.cpp
  ${SQRCTL_ROOT}/src/layout.cpp
)
add_library(sqrctl_core STATIC ${SQRCTL_CORE_SOURCES})
target_include_directories(sqrctl_core PUBLIC ${SQRCTL_ROOT}/include ${SQRCTL_ROOT}/third_party)
target_compile_options(sqrctl_core PRIVATE -fexceptions)

# The server: native HTTP + WebSocket host bridged to the SQRCTL engine. No SSL.
# serveraudio.cpp pulls in miniaudio (header-only) for local playback when --live.
add_executable(sqrctl_webserver
  main.cpp
  httpserver.cpp
  epollthread.cpp
  mainconfig.cpp
  serveraudio.cpp
)
target_include_directories(sqrctl_webserver PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(sqrctl_webserver PRIVATE sqrctl_core Threads::Threads)
target_compile_options(sqrctl_webserver PRIVATE -Wall)

find_package(Threads REQUIRED)
