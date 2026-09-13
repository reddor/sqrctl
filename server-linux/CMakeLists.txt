# Compatibility entry point. All sources and targets live in the root project.
cmake_minimum_required(VERSION 3.24)
project(sqrctl_server_compat LANGUAGES C CXX)
message(DEPRECATION "Use cmake -S .. -B ../build/native; the server is now a root target.")
set(SQRCTL_BUILD_SERVER ON CACHE BOOL "Build server" FORCE)
set(SQRCTL_BUILD_NATIVE_HOST OFF CACHE BOOL "Build CLI")
set(SQRCTL_BUILD_TESTS OFF CACHE BOOL "Build tests")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")
add_subdirectory(.. core)
