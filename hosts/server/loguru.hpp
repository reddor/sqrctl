#pragma once
// Minimal logging shim in place of loguru. Supports `LOG_S(LEVEL) << a << b;`
// and prints to stderr on end of the full expression. The level is ignored
// (kept for source compatibility with the code that was written for loguru).
#include <iostream>
#include <sstream>
#include <cstdio>
#include <cstdarg>

namespace loguru {
inline std::ostream &log_stream()
{
	return std::cerr;
}

struct LogLine
{
	std::ostringstream buf;
	~LogLine()
	{
		std::fprintf(stderr, "%s\n", buf.str().c_str());
	}
	template <class T>
	LogLine &operator<<(const T &v)
	{
		buf << v;
		return *this;
	}
};
} // namespace loguru

// The level argument is intentionally unused (the shim logs everything).
#define LOG_S(level) ::loguru::LogLine()
