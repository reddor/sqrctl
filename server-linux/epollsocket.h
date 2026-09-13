#pragma once
// Minimal, SSL-free socket base for the SQRCTL web server. Built on the
// EPollThread/EPollBase model (epollthread.h). Provides the exact interface the
// HTTPServerClient expects (getWriteBuffer / write / flush / bytesInWritebuffer
// / onData / onSocketClosed) with a single write buffer — no OpenSSL.
#include "epollthread.h"
#include <sys/types.h>
#include <sys/socket.h>
#include <unistd.h>
#include <netinet/tcp.h>
#include <netinet/in.h>
#include <cstring>
#include <cerrno>

#ifndef WRITEBUFFERSIZE
#define WRITEBUFFERSIZE (128 * 1024)
#endif

#ifndef INVALID_SOCKET
#define INVALID_SOCKET ((EPollHandle) - 1)
#endif

class EpollWebServerSocket : public EPollBase
{
protected:
	uint8_t writeBuffer[WRITEBUFFERSIZE];
	int writeBufferPos = 0;

	// Called by the epoll thread when the socket can be read / written / errored.
	void onRead() override
	{
		if (getFd() == INVALID_SOCKET)
			return;
		uint8_t buf[8192];
		int n = ::recv(getFd(), buf, sizeof(buf), 0);
		if (n > 0)
		{
			onData(buf, n);
		}
		else if (n == 0)
		{
			closeSocket("peer closed");
		}
		else if (n < 0 && !(errno == EAGAIN || errno == EWOULDBLOCK))
		{
			closeSocket("recv error");
		}
	}
	void onWrite() override
	{
		flush();
	}
	void onError() override
	{
		closeSocket("socket error");
	}

public:
	EpollWebServerSocket(EPollThread *_parent, EPollHandle _socket) : EPollBase(_parent, "webServerSocket")
	{
		if (_socket != INVALID_SOCKET)
			setFd(_socket);
		int one = 1;
		if (getFd() != INVALID_SOCKET)
			setsockopt(getFd(), SOL_SOCKET, SO_KEEPALIVE, &one, sizeof(one));
	}
	~EpollWebServerSocket() {}

	EPollHandle getSocket() const { return getFd(); }

	int bytesInWritebuffer() const { return writeBufferPos; }

	// Reserve `size` bytes in the write buffer; returns a pointer to write into,
	// or nullptr if there is no room. The caller writes into the space, then
	// flush()s. (Mirrors the interface the HTTP server was written against.)
	void *getWriteBuffer(int size)
	{
		if (getFd() == INVALID_SOCKET)
			return nullptr;
		if (writeBufferPos + size > WRITEBUFFERSIZE)
			return nullptr;
		auto p = &writeBuffer[writeBufferPos];
		writeBufferPos += size;
		return p;
	}

	// Copy `len` bytes into the write buffer; optionally flush. Returns the
	// number of bytes buffered (== len, unless the buffer was full).
	int write(void *data, int len, bool doflush = true)
	{
		if (len <= 0)
			return 0;
		// Guard against use-after-free: if the socket was closed (which may
		// happen during a prior flush() via closeSocket -> delayedFree),
		// the object may already be scheduled for deletion.
		if (getFd() == INVALID_SOCKET)
			return 0;
		if (writeBufferPos + len > WRITEBUFFERSIZE)
		{
			// buffer full: flush what we have, then retry
			flush();
			if (getFd() == INVALID_SOCKET)
				return 0; // socket was closed during flush
			if (writeBufferPos + len > WRITEBUFFERSIZE)
				return 0; // still no room (len > buffer)
		}
		memcpy(&writeBuffer[writeBufferPos], data, len);
		writeBufferPos += len;
		if (doflush)
			flush();
		return len;
	}

	// Send everything currently in the write buffer.
	void flush()
	{
		if (getFd() == INVALID_SOCKET)
			return;
		while (writeBufferPos > 0)
		{
			int sent = ::send(getFd(), writeBuffer, writeBufferPos, MSG_NOSIGNAL);
			if (sent > 0)
			{
				writeBufferPos -= sent;
				if (writeBufferPos > 0)
					memmove(writeBuffer, writeBuffer + sent, writeBufferPos);
				continue;
			}
			if (sent < 0 && (errno == EAGAIN || errno == EWOULDBLOCK))
			{
				// will retry when the socket is writable
				modifyFd(false, true);
				return;
			}
			closeSocket("send error");
			return;
		}
		// buffer empty: stop waiting for writable
		modifyFd(false, false);
		writeBufferFlushed();
	}

	// Called when the write buffer becomes empty.
	virtual void writeBufferFlushed() {}
	// The HTTP server overrides this.
	virtual void onData(void *, int) {}
	// The HTTP server overrides this.
	virtual void onSocketClosed() {}

	void closeSocket(const std::string &reason)
	{
		(void)reason;
		if (getFd() != INVALID_SOCKET)
		{
			removeFd();
			::close(getFd());
			setFd(INVALID_SOCKET);
		}
		onSocketClosed();
		delayedFree();
	}
};

// A listening socket that accepts TCP connections and hands each to a callback.
class EpollWebServerListener : public EPollBase
{
protected:
	std::string hostname;
	std::string service;
	int acceptFailCounter = 0;

	void onRead() override
	{
		if (getFd() == INVALID_SOCKET)
			return;
		sockaddr_storage addr{};
		socklen_t len = sizeof(addr);
		int clientFd = ::accept(getFd(), (sockaddr *)&addr, &len);
		if (clientFd < 0)
		{
			if (++acceptFailCounter > 8)
			{
				LOG_S(WARNING) << "accept failed " << acceptFailCounter;
				acceptFailCounter = 0;
			}
			return;
		}
		acceptFailCounter = 0;
		int one = 1;
		setsockopt(clientFd, SOL_SOCKET, SO_KEEPALIVE, &one, sizeof(one));
		clientAccept(clientFd, (sockaddr *)&addr, len, true);
	}
	void onWrite() override {}
	void onError() override {}

public:
	EpollWebServerListener(EPollThread *_parent) : EPollBase(_parent, "webServerListener") {}
	~EpollWebServerListener()
	{
		if (getFd() != INVALID_SOCKET)
		{
			removeFd();
			::close(getFd());
			setFd(INVALID_SOCKET);
		}
	}

	// Called by subclasses for each accepted connection.
	virtual void clientAccept(EPollHandle clientSocket, sockaddr *addr, socklen_t len, bool isIPv6) {}

	bool setListener(const std::string &_hostname, const std::string &_service)
	{
		hostname = _hostname;
		service = _service;
		int fd = ::socket(AF_INET, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
		if (fd < 0)
		{
			LOG_S(ERROR) << "Could not create listener socket";
			return false;
		}
		int one = 1;
		setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
		sockaddr_in addr{};
		addr.sin_family = AF_INET;
		addr.sin_addr.s_addr = INADDR_ANY;
		addr.sin_port = htons(_service.empty() ? 0 : (uint16_t)atoi(_service.c_str()));
		if (::bind(fd, (sockaddr *)&addr, sizeof(addr)) != 0)
		{
			LOG_S(ERROR) << "Could not bind to " << _service << " errno " << errno;
			::close(fd);
			return false;
		}
		if (::listen(fd, 128) != 0)
		{
			LOG_S(ERROR) << "Could not listen errno " << errno;
			::close(fd);
			return false;
		}
		setFd(fd);
		LOG_S(INFO) << "Listening on " << _hostname << ":" << _service;
		return true;
	}
	bool isListening() const { return getFd() != INVALID_SOCKET; }
};
