#pragma once
#include "net.h"
#include <cstdint>
#include <map>
#include <vector>

class SocketSource;

// All registration, dispatch and engine control run on the caller's thread.
// Deferred deletion keeps every pointer in an in-flight event batch valid.
class EventLoop {
    std::map<uint64_t, SocketSource*> sources_;
    std::vector<SocketSource*> retired_;
    uint64_t nextId_ = 1;
#ifdef __linux__
    int epollFd_ = -1;
#endif
    friend class SocketSource;
    void add(SocketSource*);
    void remove(SocketSource*);
    void modify(SocketSource*);

  public:
    EventLoop();
    ~EventLoop();
    EventLoop(const EventLoop&) = delete;
    EventLoop& operator=(const EventLoop&) = delete;
    void poll(int timeoutMs = 10);
    void collect();
};

class SocketSource {
    EventLoop* loop_;
    SocketHandle fd_ = invalidSocket;
    uint64_t id_ = 0;
    bool write_ = false;
    bool retired_ = false;
    friend class EventLoop;
    void dispatch(bool read, bool write, bool error);

  protected:
    SocketHandle getFd() const {
        return fd_;
    }
    void setFd(SocketHandle fd);
    void closeFd();
    void waitForWrite(bool enabled);
    virtual void onRead() {}
    virtual void onWrite() {}
    virtual void onError() {}
    void delayedFree();

  public:
    explicit SocketSource(EventLoop* loop) : loop_(loop) {}
    SocketSource(const SocketSource&) = delete;
    SocketSource& operator=(const SocketSource&) = delete;
    virtual ~SocketSource();
    EventLoop* getLoop() const {
        return loop_;
    }
};
