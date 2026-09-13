#include "eventloop.h"
#include <stdexcept>
#include <string>
#include <thread>
#ifdef __linux__
#include <sys/epoll.h>
#elif !defined(_WIN32)
#include <poll.h>
#endif

namespace {
std::runtime_error networkError(const char* operation) {
    return std::runtime_error(std::string(operation) + " failed (socket error " +
                              std::to_string(socketError()) + ")");
}
} // namespace

EventLoop::EventLoop() {
#ifdef _WIN32
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0)
        throw std::runtime_error("Cannot initialize Winsock");
#elif defined(__linux__)
    epollFd_ = epoll_create1(EPOLL_CLOEXEC);
    if (epollFd_ < 0)
        throw networkError("epoll_create1");
#endif
}
EventLoop::~EventLoop() {
    collect();
#ifdef _WIN32
    WSACleanup();
#elif defined(__linux__)
    ::close(epollFd_);
#endif
}
void EventLoop::add(SocketSource* source) {
    const auto id = nextId_++;
#ifdef __linux__
    epoll_event event{};
    event.events = EPOLLIN;
    event.data.u64 = id;
    if (epoll_ctl(epollFd_, EPOLL_CTL_ADD, source->fd_, &event) != 0)
        throw networkError("epoll add");
#endif
    sources_.emplace(id, source);
    source->id_ = id;
}
void EventLoop::remove(SocketSource* source) {
#ifdef __linux__
    epoll_ctl(epollFd_, EPOLL_CTL_DEL, source->fd_, nullptr);
#endif
    sources_.erase(source->id_);
    source->id_ = 0;
}
void EventLoop::modify(SocketSource* source) {
#ifdef __linux__
    epoll_event event{};
    event.events = EPOLLIN | (source->write_ ? EPOLLOUT : 0);
    event.data.u64 = source->id_;
    if (epoll_ctl(epollFd_, EPOLL_CTL_MOD, source->fd_, &event) != 0)
        throw networkError("epoll modify");
#else
    (void)source;
#endif
}
void EventLoop::poll(int timeoutMs) {
#ifdef __linux__
    epoll_event events[128]{};
    const int count = epoll_wait(epollFd_, events, 128, timeoutMs);
    if (count < 0 && !socketInterrupted())
        throw networkError("epoll_wait");
    for (int i = 0; i < count; ++i) {
        auto it = sources_.find(events[i].data.u64);
        if (it == sources_.end())
            continue; // A previous callback closed this socket.
        const auto flags = events[i].events;
        it->second->dispatch(flags & (EPOLLIN | EPOLLHUP), flags & EPOLLOUT, flags & EPOLLERR);
    }
#else
#ifdef _WIN32
    std::vector<WSAPOLLFD> descriptors;
#else
    std::vector<pollfd> descriptors;
#endif
    std::vector<uint64_t> ids;
    for (auto [id, source] : sources_) {
        descriptors.push_back({source->fd_, static_cast<short>(POLLIN | (source->write_ ? POLLOUT : 0)), 0});
        ids.push_back(id);
    }
    if (descriptors.empty()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(timeoutMs));
    } else {
#ifdef _WIN32
        const int count = WSAPoll(descriptors.data(), static_cast<ULONG>(descriptors.size()), timeoutMs);
#else
        const int count = ::poll(descriptors.data(), descriptors.size(), timeoutMs);
#endif
        if (count < 0 && !socketInterrupted())
            throw networkError("socket poll");
        for (size_t i = 0; count > 0 && i < descriptors.size(); ++i) {
            auto it = sources_.find(ids[i]);
            if (it == sources_.end())
                continue;
            const auto flags = descriptors[i].revents;
            it->second->dispatch(flags & (POLLIN | POLLHUP), flags & POLLOUT, flags & (POLLERR | POLLNVAL));
        }
    }
#endif
    collect();
}
void EventLoop::collect() {
    auto retired = std::move(retired_);
    retired_.clear();
    for (auto* source : retired)
        delete source;
}
SocketSource::~SocketSource() {
    closeFd();
}
void SocketSource::setFd(SocketHandle fd) {
    if (fd_ != invalidSocket)
        throw std::logic_error("Socket already registered");
    fd_ = fd;
    if (!nonblocking(fd_)) {
        closeNativeSocket(fd_);
        fd_ = invalidSocket;
        throw networkError("nonblocking socket");
    }
    try {
        loop_->add(this);
    } catch (...) {
        closeNativeSocket(fd_);
        fd_ = invalidSocket;
        throw;
    }
}
void SocketSource::closeFd() {
    if (fd_ == invalidSocket)
        return;
    loop_->remove(this);
    closeNativeSocket(fd_);
    fd_ = invalidSocket;
}
void SocketSource::waitForWrite(bool enabled) {
    if (write_ == enabled || fd_ == invalidSocket)
        return;
    write_ = enabled;
    loop_->modify(this);
}
void SocketSource::dispatch(bool read, bool write, bool error) {
    if (read && fd_ != invalidSocket)
        onRead();
    if (write && fd_ != invalidSocket)
        onWrite();
    if (error && fd_ != invalidSocket)
        onError();
}
void SocketSource::delayedFree() {
    if (retired_)
        return;
    retired_ = true;
    loop_->retired_.push_back(this);
}
