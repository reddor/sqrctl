#pragma once

#include <thread>
#include <vector>
#include <string>
#include <mutex>
#include <functional>
#include <sys/epoll.h>
#include <loguru.hpp>
#include <atomic>

#define MAX_EPOLL_EVENTS 1024
#define INVALID_EPOLL_FD -1

typedef int EPollHandle;

class EPollThread;

struct EPollReg
{
	uint32_t id;
	uint32_t gen;
};

class EPollBase
{
private:
	int fd = INVALID_EPOLL_FD;
	EPollThread *parent = nullptr;
	bool isFreeing = false;
	bool freeLock = false;
	bool freeAttemptWhileLocked = false;
	friend void doRelocateEpollHandler(void *sender);
	friend class EPollThread;
	std::string className;
	EPollReg epollReg{0, 0};

protected:
	bool edgeTrigger = false;
	bool waitWrite = false;

	std::string getClassName() const { return className; }
	/* returns the fd currently associated with epoll */
	int getFd() const { return fd; }
	/* sets the fd and adds it to the epoll collection/thread. returns false if fd is already set. */
	bool setFd(int newFd);
	/* removes the fd from the epoll collection/thread. returns false if no fd is set. */
	bool removeFd();
	/* modify the fd - toggles edge trigger and write notification */
	bool modifyFd(bool wantEdgeTrigger, bool wantWaitWrite);
	/* called when data is available */
	virtual void onRead() {}
	/* called when data can be written. */
	virtual void onWrite() {}
	/* called on socket error. */
	virtual void onError() {}
	/* called when class has been moved to a different thread */
	virtual void onRelocate() {}
	/* locks the class so it cannot be freed using delayedFree, i.e. during connect.
	   returns true if lock was successful */
	bool lockDelayedFree();
	/* unlocks the class after it has been locked with lockDelayedFree().
	   returns true if a delayedFree attempt was made (e.g. so you can try again to free it after unlocking) */
	bool unlockDelayedFree();

	inline void handleEpollEvent(const epoll_event &event)
	{
		if (event.events & EPOLLIN)
			onRead();
		if (event.events & EPOLLOUT)
			onWrite();
		if (event.events & EPOLLERR)
			onError();
	}

	void setClassName(const std::string &name);

public:
	EPollBase(EPollThread *_parent, const std::string &className)
	{
		parent = _parent;
		setClassName(className);
		fd = INVALID_EPOLL_FD;
		isFreeing = false;
		waitWrite = false;
		edgeTrigger = false;
		freeAttemptWhileLocked = false;
	}
	virtual ~EPollBase();
	inline EPollThread *getThread() const { return parent; }
	/* delayed free - this method should be used in callbacks (onRead etc) instead of freeing directly */
	bool delayedFree();
	/* moves class to a different thread. must be called from current parent thread */
	bool setThread(EPollThread *newParent);
	void dropHandle() { removeFd(); }
};

class EPollThread;

class EPollThreadCollection
{
private:
	bool hadThreadCrash = false;
	std::mutex mutex;
	struct ThreadEntry
	{
		EPollThread *thread;
		uint64_t lastTimestamp;
	};
	std::vector<ThreadEntry> threads;

protected:
	void threadCrashed(EPollThread *thread, std::exception &e);
	friend class EPollThread;

public:
	bool startupComplete = false;
	~EPollThreadCollection();
	void addThread(EPollThread *thread)
	{
		std::lock_guard<std::mutex> lock(mutex);
		try
		{
			threads.push_back({thread, 0});
		}
		catch (...)
		{
			LOG_S(ERROR) << "Error adding thread to collection";
		}
	}
	void removeThread(EPollThread *thread)
	{
		std::lock_guard<std::mutex> lock(mutex);
		try
		{
			for (size_t i = 0; i < threads.size(); i++)
				if (threads[i].thread == thread)
				{
					threads.erase(threads.begin() + i);
					return;
				}
		}
		catch (...)
		{
			LOG_S(ERROR) << "Error removing thread from collection";
		}

		LOG_S(INFO) << "Could not remove thread";
	}

	void logThreadInfo();
	bool checkThreads();
};

class EPollThread
{
private:
	struct EpSlot
	{
		EPollBase *ptr = nullptr;
		uint32_t gen = 1;
	};

	static inline uint64_t packEPollReg(EPollReg h)
	{
		return (uint64_t(h.gen) << 32) | uint64_t(h.id);
	}
	static inline EPollReg unpackEPollReg(uint64_t v)
	{
		return EPollReg{uint32_t(v & 0xffffffffu), uint32_t(v >> 32)};
	}

	std::vector<EpSlot> slots_;
	std::vector<uint32_t> free_;

	EPollReg allocHandle(EPollBase *p)
	{
		if (!free_.empty())
		{
			uint32_t id = free_.back();
			free_.pop_back();
			slots_[id].ptr = p;
			return EPollReg{id, slots_[id].gen};
		}
		uint32_t id = (uint32_t)slots_.size();
		slots_.push_back(EpSlot{p, 1});
		return EPollReg{id, 1};
	}

	void freeHandle(EPollReg h)
	{
		if (h.id >= slots_.size())
			return;
		EpSlot &s = slots_[h.id];
		if (s.gen != h.gen)
			return; // already freed/reused
		s.ptr = nullptr;
		s.gen++; // invalidate stale events
		free_.push_back(h.id);
	}

	EPollBase *resolve(EPollReg h) const
	{
		if (h.id >= slots_.size())
			return nullptr;
		const EpSlot &s = slots_[h.id];
		if (s.gen != h.gen)
			return nullptr;
		return s.ptr;
	}

	int epollFd;
	int epollTimeout;
	std::string name;
	std::atomic<bool> running;
	std::mutex mutex;
	std::thread *thread;
	epoll_event events[MAX_EPOLL_EVENTS];
	std::vector<std::function<void()>> callbacks;
	bool processingEpoll = false;

	uint64_t lastTimestamp = 0;
	friend void epollThreadHelperProc(EPollThread *data, std::string name);
	friend class EPollThreadCollection;

protected:
	/* thread proc/loop */
	void threadProc();

	/* called within the thread before loop */
	virtual void initialize() {}
	/* called within the thread when terminating */
	virtual void finalize() {}
	/* called in regular intervals (inbetween epoll_wait)*/
	virtual void threadTick() {}

	uint32_t watchdogThreshold;
	uint32_t currentThreadState;
	friend class EPollBase;

public:
	EPollThread(std::string _name = "", int timeout = 100, bool startThread = true);
	virtual ~EPollThread();
	bool isProcessingEPoll() const { return processingEpoll; }
	/* adds an fd to the epoll collection */
	bool addFd(int fd, EPollBase *dataPtr, bool edgeTrigger = false);
	/* removes an fd from the collection */
	bool removeFd(int fd, EPollBase *dataPtr);
	/* modifies an epoll fd */
	bool modifyFd(int fd, EPollBase *dataPtr, bool waitWrite, bool edgeTrigger = false);
	/* executes a function inside the thread. This method can be called from any thread. */
	void executeInThread(std::function<void()> func);
	/* start thread if it hasn't been started. A thread can only be started once. */
	bool start();
	/* attempts to terminate the thread gracefully */
	void terminate() { running = false; }
	/* returns whether the thread has terminated or is currently terminating */
	bool terminated() const { return !running; }
	/* waits until the thread has terminated. should call terminate() prior! */
	void waitFor();

	void detach()
	{
		if (thread)
			thread->detach();
	}

	inline void setThreadState(uint32_t newState) { currentThreadState = newState; }
	uint64_t getTimestamp() const { return lastTimestamp; }
	std::string getName() const { return name; }
};

class EPollMainThread : public EPollThread
{
public:
	EPollMainThread(int timeOut = 50) : EPollThread("main", timeOut, false)
	{
	}

	void run() { threadProc(); }
};

extern EPollThreadCollection threadCollection;
