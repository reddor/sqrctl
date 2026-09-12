#pragma once

#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <string>
#include <thread>
#include <typeinfo>
#include <chrono>
#include <sstream>

#if defined(__GNUG__)
#include <cxxabi.h>
#endif

// #define DEBUG_LOGGER

namespace dbg
{
#ifdef DEBUG_LOGGER
    inline std::string demangle(const char *name)
    {
#if defined(__GNUG__)
        int status = 0;
        char *dem = abi::__cxa_demangle(name, nullptr, nullptr, &status);
        std::string out = (status == 0 && dem) ? dem : name;
        std::free(dem);
        return out;
#else
        return name;
#endif
    }

    inline std::string now_iso8601_utc()
    {
        using namespace std::chrono;
        const auto tp = system_clock::now();
        const auto t = system_clock::to_time_t(tp);

        std::tm tm{};
#if defined(_WIN32)
        gmtime_s(&tm, &t);
#else
        gmtime_r(&t, &tm);
#endif

        char buf[32];
        std::snprintf(buf, sizeof(buf),
                      "%04d-%02d-%02dT%02d:%02d:%02dZ",
                      tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday,
                      tm.tm_hour, tm.tm_min, tm.tm_sec);
        return buf;
    }

    inline std::mutex &file_mutex()
    {
        static std::mutex m;
        return m;
    }

    inline const char *default_path()
    {
        const char *p = std::getenv("DBG_LOG_PATH");
        return (p && *p) ? p : "/tmp/bondix_debug.log";
    }

    inline void append_line(const std::string &line, const char *path = default_path())
    {
        std::lock_guard<std::mutex> lk(file_mutex());
        std::FILE *f = std::fopen(path, "a");
        if (!f)
            return;
        std::fwrite(line.data(), 1, line.size(), f);
        std::fwrite("\n", 1, 1, f);
        fflush(f);
        std::fclose(f);
    }

    template <class T>
    inline void log_ptr(const T *ptr, const char *label = nullptr, const char *path = default_path())
    {
        const void *addr = static_cast<const void *>(ptr);

        // If ptr is null, we can't dereference for dynamic type, so use T.
        const std::string type = ptr
                                     ? demangle(typeid(*ptr).name())
                                     : demangle(typeid(T).name());

        std::ostringstream tid;
        tid << std::this_thread::get_id();

        char pbuf[32];
        std::snprintf(pbuf, sizeof(pbuf), "%p", addr);

        std::string line;
        line.reserve(256);
        line += now_iso8601_utc();
        line += " tid=" + tid.str();
        if (label && *label)
        {
            line += " ";
            line += label;
        }
        line += " ptr=";
        line += pbuf;
        line += " type=";
        line += type;

        append_line(line, path);
    }
#else
    template <class T>
    inline void log_ptr(const T *, const char * = nullptr, const char * = nullptr) {}
#endif
} // namespace dbg
