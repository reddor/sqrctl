#include "epollthread.h"
#include <unistd.h>
#include <fcntl.h>
#include <loguru.hpp>
#include "utilities.h"
#include <stdio.h>
#include <string.h>
#include "debug_log.h"

void EPollBase::setClassName(const std::string &name)
{
	dbg::log_ptr(this, name.c_str());
	className = name;
}
EPollThreadCollection threadCollection;

EPollThreadCollection::~EPollThreadCollection()
{
	while (threads.size() > 0)
	{
		delete threads[0].thread;
	}
}

void EPollThreadCollection::threadCrashed(EPollThread *thread, std::exception &e)
{
	LOG_S(INFO) << "Thread crashed with message: " << e.what();
	LOG_S(INFO) << "Thread name: " << thread->getName();
	hadThreadCrash = true;
}

void EPollThreadCollection::logThreadInfo()
{
	std::lock_guard<std::mutex> lock(mutex);
	try
	{
		auto time = getMicroseconds();
		for (size_t i = 0; i < threads.size(); i++)
		{
			auto t = threads[i].thread;
			auto d = t->getTimestamp();
			uint64_t lastResponse = 0;
			if (d == 0)
			{
				if (threads[i].lastTimestamp == 0)
					threads[i].lastTimestamp = time;
				else
					lastResponse = time - threads[i].lastTimestamp;
			}
			else
			{
				lastResponse = threads[i].lastTimestamp == 0 ? 0 : (time - d);
				threads[i].lastTimestamp = d;
			}

			// if (lastResponse > 500 * 1000)
			{
				LOG_S(INFO) << "Thread '" << t->getName() << "' Last Response: " << (lastResponse / 1000.f) << "ms, state " << (t->currentThreadState);
			}
		}

		if (hadThreadCrash)
			LOG_S(INFO) << "Additionally, a thread exception was reported";
	}
	catch (...)
	{
	}
}

bool EPollThreadCollection::checkThreads()
{
	std::lock_guard<std::mutex> lock(mutex);
	bool failed = hadThreadCrash;
	try
	{
		auto time = getMicroseconds();
		for (size_t i = 0; i < threads.size(); i++)
		{
			auto t = threads[i].thread;
			auto d = t->getTimestamp();
			uint64_t lastResponse = 0;
			if (d == 0)
			{
				if (threads[i].lastTimestamp == 0)
					threads[i].lastTimestamp = time;
				else
					lastResponse = time - threads[i].lastTimestamp;
			}
			else
			{
				lastResponse = threads[i].lastTimestamp == 0 ? 0 : (time - d);
				threads[i].lastTimestamp = d;
			}

			if (lastResponse > (startupComplete ? threads[i].thread->watchdogThreshold : 60000) * 1000)
			{
				failed = true;
			}
		}
	}
	catch (...)
	{
	}

	return !failed;
}

void EPollThread::threadProc()
{
	getMicroseconds(&lastTimestamp);
	setThreadState(1);
	try
	{
		srand(time(NULL));
		initialize();

		while (!terminated())
		{
			setThreadState(2);
			int eventCount = epoll_wait(epollFd, &events[0], MAX_EPOLL_EVENTS, epollTimeout);
			getMicroseconds(&lastTimestamp);
			setThreadState(3);
			processingEpoll = true;
			for (int i = 0; i < eventCount; i++)
			{
				EPollReg h = unpackEPollReg(events[i].data.u64);
				EPollBase *handler = resolve(h);
				if (!handler)
				{
					// LOG_S(WARNING) << "Dropping stale event " << (uintptr_t)handler;
					continue; // stale event, ignore safely
				}

				handler->handleEpollEvent(events[i]);
			}

			processingEpoll = false;
			setThreadState(4);
			size_t callbackPos = 0;
			mutex.lock();

			// prevent infinitive loop in case callbacks add another callback..
			size_t callbacksSize = callbacks.size();
			while (callbacksSize > callbackPos)
			{
				auto &cb = callbacks[callbackPos++];
				if (cb)
				{
					mutex.unlock();
					try
					{
						cb();
					}
					catch (std::exception &e)
					{
						LOG_S(ERROR) << "Error in callback: " << e.what();
					}
					mutex.lock();
				}
				else
					LOG_S(ERROR) << "Received nullpointer callback";
			}

			if (callbackPos > 0)
				callbacks.erase(callbacks.begin(), callbacks.begin() + callbackPos);
			mutex.unlock();

			setThreadState(5);
			getMicroseconds(&lastTimestamp);
			threadTick();
		}

		setThreadState(6);
		finalize();
		setThreadState(7);
	}
	catch (std::exception &e)
	{
		threadCollection.threadCrashed(this, e);
	}
}

void EPollThread::executeInThread(std::function<void()> func)
{
	if (func == nullptr)
	{
		LOG_S(WARNING) << "Trying to pass nullptr proc";
		return;
	}

	std::lock_guard<std::mutex> lock(mutex);
	callbacks.push_back(func);
}

bool EPollThread::addFd(int fd, EPollBase *dataPtr, bool edgeTrigger)
{
	std::string temp = "addFd " + dataPtr->className;
	dbg::log_ptr(dataPtr, temp.c_str());

	// status flags: NONBLOCK
	int fl = fcntl(fd, F_GETFL, 0);
	if (fl >= 0)
		fcntl(fd, F_SETFL, fl | O_NONBLOCK);

	// fd flags: CLOEXEC
	int fdfl = fcntl(fd, F_GETFD, 0);
	if (fdfl >= 0)
		fcntl(fd, F_SETFD, fdfl | FD_CLOEXEC);

	// allocate handle and store in object
	dataPtr->epollReg = allocHandle(dataPtr);

	epoll_event event{};
	event.events = EPOLLIN;
	if (edgeTrigger)
		event.events |= EPOLLET;

	event.data.u64 = packEPollReg(dataPtr->epollReg);

	auto result = epoll_ctl(epollFd, EPOLL_CTL_ADD, fd, &event) >= 0;

	if (!result)
	{
		LOG_S(WARNING) << "Failed to add fd " << fd;
		freeHandle(dataPtr->epollReg);
		dataPtr->epollReg = EPollReg{0, 0};
	}

	return result;
}

bool EPollThread::removeFd(int fd, EPollBase *dataPtr)
{
	std::string temp = "removeFd " + (dataPtr ? dataPtr->className : "unknown");
	dbg::log_ptr(dataPtr, temp.c_str());

	bool result = epoll_ctl(epollFd, EPOLL_CTL_DEL, fd, nullptr) >= 0;
	if (!result)
	{
		LOG_S(WARNING) << "Failed to remove fd " << fd;
		return false;
	}

	// Invalidate queued events immediately
	if (dataPtr)
	{
		freeHandle(dataPtr->epollReg);
		dataPtr->epollReg = EPollReg{0, 0};
	}

	return result;
}

bool EPollThread::modifyFd(int fd, EPollBase *dataPtr, bool waitWrite, bool edgeTrigger)
{
	std::string temp = "modifyFd " + (dataPtr ? dataPtr->className : "unknown");
	dbg::log_ptr(dataPtr, temp.c_str());

	epoll_event event{};
	event.events = EPOLLIN;
	if (waitWrite)
		event.events |= EPOLLOUT;
	if (edgeTrigger)
		event.events |= EPOLLET;

	// IMPORTANT: keep the same handle; do not allocate a new one on MOD
	event.data.u64 = packEPollReg(dataPtr->epollReg);

	bool result = epoll_ctl(epollFd, EPOLL_CTL_MOD, fd, &event) >= 0;
	if (!result)
		LOG_S(WARNING) << "Failed to modify fd " << fd;

	return result;
}

bool EPollThread::start()
{
	if (thread)
		return false;

	thread = new std::thread([this]()
							 { this->threadProc(); });
	return thread != nullptr;
}

EPollThread::EPollThread(std::string _name, int timeOut, bool startThread) : name(_name)
{
	watchdogThreshold = 5000;
	currentThreadState = 0;

	name = _name;
	running = true;
	epollTimeout = timeOut;
	epollFd = epoll_create1(EPOLL_CLOEXEC);
	thread = nullptr;
	if (startThread)
		start();

	threadCollection.addThread(this);
}

EPollThread::~EPollThread()
{
	threadCollection.removeThread(this);

	if (running)
		terminate();

	waitFor();

	for (size_t i = 0; i < callbacks.size(); i++)
		callbacks[i]();
	callbacks.clear();

	if (thread)
	{
		delete thread;
		thread = nullptr;
	}

	close(epollFd);
}

void EPollThread::waitFor()
{
	if (thread && thread->joinable())
		thread->join();
}

EPollBase::~EPollBase()
{
	dbg::log_ptr(this, "free");

	if (parent)
	{
		if (parent->isProcessingEPoll())
			LOG_S(WARNING) << "Removing object '" << className << "' while processing events";

		if (fd != INVALID_EPOLL_FD)
		{
			parent->removeFd(fd, this);
		}
		parent = nullptr;
	}
}

bool EPollBase::setFd(int newFd)
{
	if (fd != INVALID_EPOLL_FD)
	{
		LOG_S(WARNING) << "Cannot update fd";
		return false;
	}

	fd = newFd;
	return parent ? parent->addFd(fd, this, edgeTrigger) : true;
}

bool EPollBase::removeFd()
{
	if (fd == INVALID_EPOLL_FD)
		return false;

	if (parent ? parent->removeFd(fd, this) : true)
	{
		fd = INVALID_EPOLL_FD;
		return true;
	}

	return false;
}

bool EPollBase::modifyFd(bool wantEdgeTrigger, bool wantWaitWrite)
{
	if ((wantEdgeTrigger != edgeTrigger) || (wantWaitWrite != waitWrite))
	{
		edgeTrigger = wantEdgeTrigger;
		waitWrite = wantWaitWrite;
		return (parent && (fd != INVALID_EPOLL_FD)) ? parent->modifyFd(fd, this, waitWrite, edgeTrigger) : true;
	}

	return true;
}

bool EPollBase::lockDelayedFree()
{
	if (isFreeing)
		return false;
	freeLock = true;
	return true;
}

bool EPollBase::unlockDelayedFree()
{
	if (freeLock)
	{
		freeLock = false;
		if (freeAttemptWhileLocked)
		{
			freeAttemptWhileLocked = false;
			return true;
		}

		freeAttemptWhileLocked = false;
	}
	return false;
}

bool EPollBase::delayedFree()
{
	if ((!parent) || isFreeing)
		return false;
	if (freeLock)
	{
		freeAttemptWhileLocked = true;
		return false;
	}

	isFreeing = true;
	parent->executeInThread([this]()
							{ delete this; });
	return true;
}

bool EPollBase::setThread(EPollThread *newParent)
{
	if (isFreeing)
		return false;

	if ((fd != INVALID_EPOLL_FD) && parent)
		parent->removeFd(fd, this);

	parent = nullptr;

	if (newParent)
	{
		newParent->executeInThread(
			[this, newParent]()
			{
				this->parent = newParent;
				if (this->fd != INVALID_EPOLL_FD)
					newParent->addFd(this->fd, this, this->edgeTrigger);

				this->onRelocate();
			});
	}

	return true;
}