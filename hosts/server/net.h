#pragma once
// Keep native socket handles pointer-sized on Windows. No networking dependency
// leaks into the engine or the WASM build.
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
using SocketHandle = SOCKET;
using SocketLength = int;
inline constexpr SocketHandle invalidSocket = INVALID_SOCKET;
inline void closeNativeSocket(SocketHandle fd) {
    closesocket(fd);
}
inline int socketError() {
    return WSAGetLastError();
}
inline bool socketWouldBlock() {
    return socketError() == WSAEWOULDBLOCK;
}
inline bool socketInterrupted() {
    return socketError() == WSAEINTR;
}
inline bool nonblocking(SocketHandle fd) {
    u_long enabled = 1;
    return ioctlsocket(fd, FIONBIO, &enabled) == 0;
}
inline constexpr int sendFlags = 0;
#else
#include <arpa/inet.h>
#include <cerrno>
#include <fcntl.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <unistd.h>
using SocketHandle = int;
using SocketLength = socklen_t;
inline constexpr SocketHandle invalidSocket = -1;
inline void closeNativeSocket(SocketHandle fd) {
    ::close(fd);
}
inline int socketError() {
    return errno;
}
inline bool socketWouldBlock() {
    return errno == EAGAIN || errno == EWOULDBLOCK;
}
inline bool socketInterrupted() {
    return errno == EINTR;
}
inline bool nonblocking(SocketHandle fd) {
    int flags = fcntl(fd, F_GETFL, 0);
    int descriptorFlags = fcntl(fd, F_GETFD, 0);
    return flags >= 0 && descriptorFlags >= 0 && fcntl(fd, F_SETFL, flags | O_NONBLOCK) == 0 &&
           fcntl(fd, F_SETFD, descriptorFlags | FD_CLOEXEC) == 0;
}
#ifdef MSG_NOSIGNAL
inline constexpr int sendFlags = MSG_NOSIGNAL;
#else
inline constexpr int sendFlags = 0;
#endif
#endif

inline int socketOption(SocketHandle fd, int level, int option, int value) {
    return setsockopt(fd, level, option, reinterpret_cast<const char*>(&value), sizeof(value));
}
