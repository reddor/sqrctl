#pragma once
// Minimal utilities for the SQRCTL web server. Only the symbols actually used by
// the server/epoll/http code are provided here (no OpenSSL, no sane project).
#include <string>
#include <cstdint>
#include <chrono>

// Monotonic-ish wall clock in microseconds, matching the sane utilities.h API
// the code was written against.
inline uint64_t getMicroseconds()
{
	return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now().time_since_epoch())
		.count();
}
inline bool getMicroseconds(uint64_t *target)
{
	if (!target)
		return false;
	*target = getMicroseconds();
	return true;
}

inline std::string urldecode(const std::string &src)
{
	std::string out;
	out.reserve(src.size());
	auto hex = [](char c) -> int {
		if (c >= '0' && c <= '9')
			return c - '0';
		if (c >= 'a' && c <= 'f')
			return c - 'a' + 10;
		if (c >= 'A' && c <= 'F')
			return c - 'A' + 10;
		return -1;
	};
	for (size_t i = 0; i < src.size(); i++)
	{
		if (src[i] == '%' && i + 2 < src.size())
		{
			int hi = hex(src[i + 1]);
			int lo = hex(src[i + 2]);
			if (hi >= 0 && lo >= 0)
			{
				out.push_back((char)(hi * 16 + lo));
				i += 2;
				continue;
			}
		}
		if (src[i] == '+')
		{
			out.push_back(' ');
			continue;
		}
		out.push_back(src[i]);
	}
	return out;
}

inline std::string urlencode(const std::string &src)
{
	static const char *hex = "0123456789ABCDEF";
	std::string out;
	out.reserve(src.size());
	for (unsigned char c : src)
	{
		if (isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~')
			out.push_back((char)c);
		else
		{
			out.push_back('%');
			out.push_back(hex[c >> 4]);
			out.push_back(hex[c & 15]);
		}
	}
	return out;
}
