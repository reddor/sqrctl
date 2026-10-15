#include "../server/net.h"
#include "osc.hpp"
#include <array>
#include <chrono>
#include <iostream>

namespace sqrctl::osc {
struct Receiver::State {
    SocketHandle socket = invalidSocket;
    uint16_t port = 0;
    bool live;
    Submit submit;
    // Room for any IPv4 UDP datagram, so oversized packets cannot be truncated
    // into a valid command. decode() applies the smaller application limit.
    std::array<uint8_t, 65536> buffer{};
    std::chrono::steady_clock::time_point nextWarning{};

    State(bool live_, Submit submit_) : live(live_), submit(std::move(submit_)) {
#ifdef _WIN32
        WSADATA data{};
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0)
            throw std::runtime_error("Cannot initialize OSC Winsock");
#endif
    }
    ~State() {
        if (socket != invalidSocket)
            closeNativeSocket(socket);
#ifdef _WIN32
        WSACleanup();
#endif
    }
    void warning(const std::string& message) {
        const auto now = std::chrono::steady_clock::now();
        if (now >= nextWarning) {
            std::cerr << "OSC packet rejected: " << message.substr(0, 256) << '\n';
            nextWarning = now + std::chrono::seconds(1);
        }
    }
};

Receiver::Receiver(const std::string& address, uint16_t port, bool live, Submit submit)
    : state_(std::make_unique<State>(live, std::move(submit))) {
    sockaddr_in local{};
    local.sin_family = AF_INET;
    local.sin_port = htons(port);
    if (inet_pton(AF_INET, address.c_str(), &local.sin_addr) != 1)
        throw std::runtime_error("--osc-bind must be a numeric IPv4 address");
    state_->socket = ::socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (state_->socket == invalidSocket)
        throw std::runtime_error("Cannot create OSC UDP socket");
#ifdef _WIN32
    // Match POSIX's exclusive binding default; never share a control port.
    if (socketOption(state_->socket, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, 1) != 0)
        throw std::runtime_error("Cannot configure OSC UDP socket");
#endif
    if (!nonblocking(state_->socket) ||
        ::bind(state_->socket, reinterpret_cast<sockaddr*>(&local), sizeof(local)) != 0)
        throw std::runtime_error("Cannot bind OSC UDP socket to " + address + ":" + std::to_string(port));
    SocketLength size = sizeof(local);
    if (getsockname(state_->socket, reinterpret_cast<sockaddr*>(&local), &size) != 0)
        throw std::runtime_error("Cannot query OSC UDP port");
    state_->port = ntohs(local.sin_port);
}
Receiver::~Receiver() = default;
uint16_t Receiver::port() const {
    return state_->port;
}
void Receiver::poll() {
    // Bound work per control-loop turn so a sender cannot starve other clients.
    for (unsigned i = 0; i < 32; ++i) {
        const auto count = recvfrom(state_->socket, reinterpret_cast<char*>(state_->buffer.data()),
                                    static_cast<int>(state_->buffer.size()), 0, nullptr, nullptr);
        if (count < 0) {
            if (!socketWouldBlock() && !socketInterrupted())
                state_->warning("UDP receive error " + std::to_string(socketError()));
            break;
        }
        try {
            const auto requests =
                decode(std::span(state_->buffer.data(), static_cast<size_t>(count)), state_->live);
            for (const auto& request : requests)
                state_->submit(request.method, request.params);
        } catch (const std::exception& error) {
            state_->warning(error.what());
        }
    }
}
} // namespace sqrctl::osc
