#pragma once
#include "eventloop.h"
#include <algorithm>
#include <cstring>
#include <stdexcept>
#include <string>
#include <vector>

inline constexpr int WRITEBUFFERSIZE = 128 * 1024;

class WebServerSocket : public SocketSource {
    // A bounded queue handles partial sends and frames larger than a TCP write.
    // A slow client is disconnected instead of silently losing protocol bytes.
    static constexpr size_t maxQueuedBytes = 8 * 1024 * 1024;
    std::vector<char> output_;
    size_t sent_ = 0;
    bool flushing_ = false;

  protected:
    void onRead() override {
        char buffer[8192];
        int count = ::recv(getFd(), buffer, sizeof(buffer), 0);
        if (count > 0)
            onData(buffer, count);
        else if (count == 0 || (!socketWouldBlock() && !socketInterrupted()))
            closeSocket("peer closed");
    }
    void onWrite() override {
        flush();
    }
    void onError() override {
        closeSocket("socket error");
    }

  public:
    WebServerSocket(EventLoop* loop, SocketHandle socket) : SocketSource(loop) {
        setFd(socket);
        socketOption(socket, SOL_SOCKET, SO_KEEPALIVE, 1);
        socketOption(socket, IPPROTO_TCP, TCP_NODELAY, 1);
    }
    SocketHandle getSocket() const {
        return getFd();
    }
    int bytesInWritebuffer() const {
        return static_cast<int>(output_.size() - sent_);
    }
    void* getWriteBuffer(int size) {
        if (size < 0 || getFd() == invalidSocket)
            return nullptr;
        if (static_cast<size_t>(size) > maxQueuedBytes - bytesInWritebuffer()) {
            closeSocket("outgoing queue limit");
            return nullptr;
        }
        if (sent_) {
            output_.erase(output_.begin(), output_.begin() + sent_);
            sent_ = 0;
        }
        auto offset = output_.size();
        output_.resize(offset + size);
        return output_.data() + offset;
    }
    int write(const void* data, int size, bool doFlush = true) {
        if (size > 0) {
            auto* buffer = getWriteBuffer(size);
            if (!buffer)
                return 0;
            std::memcpy(buffer, data, size);
        }
        if (doFlush)
            flush();
        return size;
    }
    virtual void flush() {
        if (flushing_ || getFd() == invalidSocket)
            return;
        flushing_ = true;
        while (sent_ < output_.size()) {
            int count = ::send(getFd(), output_.data() + sent_, bytesInWritebuffer(), sendFlags);
            if (count > 0)
                sent_ += count;
            else if (count < 0 && socketInterrupted())
                continue;
            else if (count < 0 && socketWouldBlock()) {
                waitForWrite(true);
                flushing_ = false;
                return;
            } else {
                flushing_ = false;
                closeSocket("send error");
                return;
            }
        }
        output_.clear();
        sent_ = 0;
        waitForWrite(false);
        flushing_ = false;
        writeBufferFlushed();
    }
    virtual void writeBufferFlushed() {}
    virtual void onData(void*, int) {}
    virtual void onSocketClosed() {}
    void closeSocket(const std::string&) {
        if (getFd() == invalidSocket)
            return;
        closeFd();
        onSocketClosed();
        delayedFree();
    }
};

class WebServerListener : public SocketSource {
  protected:
    void onRead() override {
        sockaddr_storage address{};
        SocketLength length = sizeof(address);
        auto client = ::accept(getFd(), reinterpret_cast<sockaddr*>(&address), &length);
        if (client != invalidSocket)
            clientAccept(client, reinterpret_cast<sockaddr*>(&address), length);
        else if (!socketWouldBlock() && !socketInterrupted())
            throw std::runtime_error("Socket accept failed");
    }
    virtual void clientAccept(SocketHandle, sockaddr*, SocketLength) = 0;

  public:
    explicit WebServerListener(EventLoop* loop) : SocketSource(loop) {}
    void listen(const std::string& address, uint16_t port) {
        auto socket = ::socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (socket == invalidSocket)
            throw std::runtime_error("Cannot create listener socket");
#ifdef _WIN32
        socketOption(socket, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, 1);
#else
        socketOption(socket, SOL_SOCKET, SO_REUSEADDR, 1);
#endif
        sockaddr_in endpoint{};
        endpoint.sin_family = AF_INET;
        endpoint.sin_port = htons(port);
        if (inet_pton(AF_INET, address.c_str(), &endpoint.sin_addr) != 1 ||
            ::bind(socket, reinterpret_cast<sockaddr*>(&endpoint), sizeof(endpoint)) != 0 ||
            ::listen(socket, 128) != 0) {
            closeNativeSocket(socket);
            throw std::runtime_error("Cannot listen on " + address + ":" + std::to_string(port));
        }
        setFd(socket);
    }
    uint16_t port() const {
        sockaddr_in address{};
        SocketLength size = sizeof(address);
        if (getsockname(getFd(), reinterpret_cast<sockaddr*>(&address), &size) != 0)
            throw std::runtime_error("Cannot read listener port");
        return ntohs(address.sin_port);
    }
};
