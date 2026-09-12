#pragma once

#include <string>
#include <vector>
#include <algorithm>
#include <loguru.hpp>
#include "utilities.h"
#include <map>

class URLParser
{
public:
	bool isHttp;
	std::string host;
	std::string port;
	std::string path;
	std::string parameter;

	bool parse(std::string url)
	{
		host = "";
		port = "80";
		path = "";
		isHttp = true;
		if (url.substr(0, 7) == "http://")
		{
			url = url.substr(7);
		}
		else if (url.substr(0, 8) == "https://")
		{
			isHttp = false;
			port = "443";
			url = url.substr(8);
		}

		for (size_t i = 0; i < url.size(); i++)
		{
			if (url[i] == ':')
			{
				host = url.substr(0, i);
				port = "";
				for (size_t j = i + 1; j < url.size(); j++)
				{
					if (url[j] == '/')
					{
						port = url.substr(i + 1, j - (i + 1));
						path = url.substr(j);
						break;
					}
				}

				if (port == "")
				{
					return false;
				}
				break;
			}
			else if (url[i] == '/')
			{
				host = url.substr(0, i);
				path = url.substr(i);
				break;
			}
		}

		if (path.find("?") != std::string::npos)
		{
			parameter = path.substr(path.find("?") + 1);
			path = path.substr(0, path.find("?"));
		}
		else
		{
			parameter = "";
		}

		return true;
	}
};

class HTTPResponse
{
private:
	struct HeaderEntry
	{
		std::string name;
		std::string value;
	};

public:
	std::vector<HeaderEntry> headers;
	std::string version;
	void clear(const std::string &_version)
	{
		version = _version;
		headers.clear();
	}
	std::string build(const std::string &response)
	{
		std::string result = version + " " + response + "\r\n";
		for (size_t i = 0; i < headers.size(); i++)
			result += headers[i].name + ": " + headers[i].value + "\r\n";
		result += "\r\n";
		return result;
	}

	void addHeader(const std::string &name, const std::string &value) { headers.push_back({name, value}); }

	void updateHeader(const std::string &name, const std::string &value)
	{
		for (size_t i = 0; i < headers.size(); i++)
		{
			if (headers[i].name == name)
			{
				headers[i].value = value;
				return;
			}
		}

		headers.push_back({name, value});
	}

	std::string getHeader(const std::string &name)
	{
		std::string hn = name;
		std::transform(hn.begin(), hn.end(), hn.begin(),
					   ::tolower);
		for (size_t i = 0; i < headers.size(); i++)
		{
			std::string s = headers[i].name;
			transform(s.begin(), s.end(), s.begin(),
					  ::tolower);
			if (s == hn)
				return headers[i].value;
		}

		return "";
	}

	bool parse(const char *begin, const char *end, std::string &responseCode, std::string &responseMessage)
	{
		version = "";
		responseCode = "";
		responseMessage = "";
		std::string headerName = "";
		std::string headerValue = "";
		headers.clear();

		enum
		{
			HttpVersion,
			ResponseCode,
			ResponseMessage,
			HeaderName,
			HeaderValue,
			LastLine,
		} state = HttpVersion;

		while (begin < end)
		{
			const char chr = *begin;
			begin++;
			bool isNewLine = chr == '\r';
			if (isNewLine)
			{
				if ((begin == end) || (*begin != '\n'))
				{
					return false;
				}
				begin++;
			}

			switch (state)
			{
			case HttpVersion:
				if (isNewLine)
					return false;

				if (chr == ' ')
					state = ResponseCode;
				else
					version += chr;

				break;

			case ResponseCode:
				if (isNewLine)
					return false;

				if (chr == ' ')
					state = ResponseMessage;
				else
					responseCode += chr;

				break;

			case ResponseMessage:
				if (isNewLine)
					state = HeaderName;
				else
					responseMessage += chr;

				break;

			case HeaderName:
				if (isNewLine)
					return begin == end;

				if (begin == end)
					return false;

				if (chr == ':')
				{
					if (*begin != ' ')
						return false;

					begin++;
					state = HeaderValue;
				}
				else
				{
					headerName += chr;
				}

				break;

			case HeaderValue:
				if (isNewLine)
				{
					state = HeaderName;
					headers.push_back({headerName, headerValue});
					headerName = headerValue = "";
				}
				else
				{
					headerValue += chr;
				}

				break;

			case LastLine:
				if (isNewLine && (begin == end))
				{
					return true;
				}
				return false;
			}
		}

		return false;
	}

	static bool urlPathToAbsolutePath(const std::string &url, const std::string &baseDirectory, std::string &out)
	{
		try
		{
			if ((url.length() == 0) || (url[0] != '/'))
				return false;

			std::string s = url;
			auto i = s.find("/./");

			while (i != std::string::npos)
			{
				s.replace(i, 3, "/");
				i = s.find("/./");
			}

			i = s.find("/../");
			while (i != std::string::npos)
			{
				if (i == 0)
				{
					return false;
				}
				auto j = s.find_last_of("/", i - 1);
				s.erase(j, i + 3);
				i = s.find("/../");
			}
			out = baseDirectory + s;
		}
		catch (...)
		{
			// LOG_S(INFO) << url;
			return false;
		}
		return true;
	}

	static std::string getMimeType(const std::string &file)
	{
		std::string ext = file;
		ext.erase(0, ext.find_last_of(".") + 1);
		if ((ext == "html") || (ext == "htm"))
			return "text/html; charset=utf-8";
		if (ext == "js")
			return "application/javascript; charset=utf-8";
		if ((ext == "jpg") || (ext == "jpeg") || (ext == "jpe"))
			return "image/jpeg";
		if (ext == "png")
			return "image/png";
		if (ext == "svg")
			return "image/svg+xml";
		if (ext == "css")
			return "text/css";
		return "text/plain";
	}

	static void getHTTPStatusCode(uint16_t statusCode, std::string &title, std::string &description)
	{
		switch (statusCode)
		{
		case 100:
			title = "Continue";
			break;
		case 101:
			title = "Switching Protocols";
			break;
		case 102:
			title = "Processing";
			break;
		case 200:
			title = "OK";
			break;
		case 201:
			title = "Created";
			break;
		case 202:
			title = "Accepted";
			break;
		case 203:
			title = "Non-Authoritative Information";
			break;
		case 204:
			title = "No content";
			break;
		case 205:
			title = "Reset Content";
			break;
		case 206:
			title = "Partial Content";
			break;
		case 207:
			title = "Multi-Status";
			break;
		case 208:
			title = "Already reported";
			break;
		case 226:
			title = "IM used";
			break;
		case 300:
		{
			title = "Multiple Choices";
			description = "Multiple options are available for this resource";
			break;
		}
		case 301:
		{
			title = "Moved";
			description = "The resource has moved.";
			break;
		}

		case 302:
		{
			title = "Found";
			description = "The resource has moved temporarily, see other.";
			break;
		}

		case 303:
		{
			title = "See other";
			description = "The resource you requested is available elsewhere.";
			break;
		}

		case 304:
			title = "Not modified";
			break;
		case 305:
		{
			title = "Use Proxy";
			description = "This resource is only available through a proxy.";
			break;
		}

		case 306:
			title = "Switch Proxy";
			break;
		case 307:
		{
			title = "Temporary Redirect";
			description = "The request should be repeated with another URI.";
			break;
		}

		case 308:
		{
			title = "Permanent Redirect";
			description = "The request should be repeated with another URI.";
			break;
		}

		case 400:
		{
			title = "Bad Request";
			description = "The server could not decipher your request.";
			break;
		}

		case 401:
		{
			title = "Unauthorized";
			description = "Authorization is required to view this resource.";
			break;
		}

		case 402:
		{
			title = "Payment Required";
			description = "Reserved for future use.";
			break;
		}

		case 403:
		{
			title = "Forbidden";
			description = "You do not have the right permissions to view this resource.";
			break;
		}

		case 404:
		{
			title = "Not Found";
			description = "The resource could not be found.";
			break;
		}

		case 405:
		{
			title = "Method not allowed";
			description = "This request method is not supported for this resource.";
			break;
		}

		case 406:
		{
			title = "Not acceptable";
			description = "The resource is not inacceptable for you.";
			break;
		}

		case 407:
		{
			title = "Proxy Authentication Required";
			description = "You must first authenticate yourself with the proxy.";
			break;
		}

		case 408:
		{
			title = "Request Timeout";
			description = "You did not produce a request within a time that the server deems socially acceptable.";
			break;
		}

		case 409:
		{
			title = "Conflict";
			description = "Your request could not be processed because of a conflict within the request.";
			break;
		}

		case 410:
		{
			title = "Gone";
			description = "This resource is gone forever.";
			break;
		}

		case 411:
		{
			title = "Length Required";
			description = "Your request did not specify the length of your content.";
			break;
		}

		case 412:
		{
			title = "Precondition Failed";
			description = "The preconditions in your request could not be fulfilled.";
			break;
		}

		case 413:
		{
			title = "Payload Too Large";
			description = "Your request is larger than what the server is willing to handle.";
			break;
		}

		case 414:
		{
			title = "URI Too Long";
			description = "The URI in your request is too long.";
			break;
		}

		case 415:
		{
			title = "Unsupported Media Type";
			description = "The media type you supplied is not supported for this resource.";
			break;
		}

		case 416:
		{
			title = "Range Not Satisfiable";
			description = "The range you requested cannot be served.";
			break;
		}

		case 417:
		{
			title = "Expectation Failed";
			description = "The server cannot fulfill the requirements in your request.";
			break;
		}

		case 418:
		{
			title = "I'm a teapot";
			description = "The requested entity body is short and stout.";
			break;
		}

		case 421:
		{
			title = "Misdirected Request";
			description = "Your request was directed at a server that is not able to produce a response.";
			break;
		}

		case 422:
		{
			title = "Unprocessable Entity";
			description = "Your request was well-formed but contained semantic errors";
			break;
		}

		case 423:
		{
			title = "Locked";
			description = "This resource is locked.";
			break;
		}

		case 424:
		{
			title = "Failed Dependency";
			description = "Your request failed because a previous request failed.";
			break;
		}

		case 426:
		{
			title = "Upgrade Required";
			description = "You should upgrade to a better protocol.";
			break;
		}

		case 428:
		{
			title = "Precondition Required";
			description = "Your request must be conditional.";
			break;
		}

		case 429:
		{
			title = "Too Many Requests";
			description = "You have exceeded the maximum number of requests for a given time.";
			break;
		}

		case 431:
		{
			title = "Request Header Fields Too Large";
			description = "The header fields in your request are too large.";
			break;
		}

		case 451:
		{
			title = "Unavailable For Legal Reasons";
			description = "The resource you are trying to access is not available in your country because of legal reasons.";
			break;
		}

		case 500:
		{
			title = "Internal Server Error";
			description = "There is something wrong with the server.";
			break;
		}

		case 501:
		{
			title = "Not Implemented";
			description = "The server undestands your request, but has no means to act on it.";
			break;
		}

		case 502:
		{
			title = "Bad Gateway";
			description = "The server received an invalid response from the upstream server.";
			break;
		}

		case 503:
		{
			title = "Service Unavailable";
			description = "The server is currently unavailable.";
			break;
		}

		case 504:
		{
			title = "Gateway Timeout";
			description = "The upstream server did not respond in a timely matter.";
			break;
		}

		case 505:
		{
			title = "HTTP Version Not Supported";
			description = "The server does not support the HTTP protocol version in your request.";
			break;
		}

		case 506:
		{
			title = "Variant Also Negotiates";
			description = "For more information, read RFC 2295!";
			break;
		}

		case 507:
		{
			title = "Insufficient Storage";
			description = "The server is unable to store the representation needed to complete the request.";
			break;
		}

		case 508:
		{
			title = "Loop Detected";
			description = "The server detected an infinite loop while trying to process your request.";
			break;
		}

		case 510:
		{
			title = "Not Extended";
			description = "Your request cannot be fulfilled without further extensions.";
			break;
		}

		case 511:
		{
			title = "Network Authentication Required";
			description = "I'm a captive portal!";
			break;
		}

		default:
			title = std::to_string(statusCode) + " Error";
			description = "No error description available.";
			break;
		}
	}
};

class HTTPUrlencodedForm
{
private:
	struct Entry
	{
		std::string name;
		std::string value;
	};
	std::vector<Entry> parameters;

public:
	std::string get(const std::string &name)
	{
		for (size_t i = 0; i < parameters.size(); i++)
			if (parameters[i].name == name)
				return parameters[i].value;
		return "";
	}

	bool contains(const std::string &name)
	{
		for (size_t i = 0; i < parameters.size(); i++)
			if (parameters[i].name == name)
				return true;
		return false;
	}
	bool parse(const std::string &parameter)
	{
		parameters.clear();

		if (parameter.find('=') != std::string::npos)
		{
			bool isValue = false;
			size_t a = 0;
			size_t b = 0;
			for (size_t i = 0; i < parameter.size(); i++)
			{
				if (!isValue)
				{
					if (parameter[i] == '=')
					{
						b = i;
						isValue = true;
					}
					else if (parameter[i] == '&')
					{
						if (a != i)
							parameters.push_back({urldecode(parameter.substr(a, i - a)), ""});
						a = i + 1;
					}
				}
				else
				{
					if (parameter[i] == '&')
					{
						parameters.push_back(
							{urldecode(parameter.substr(a, b - a)),
							 urldecode(parameter.substr(b + 1, i - (b + 1)))});
						isValue = false;
						a = i + 1;
					}
				}
			}
			if (isValue)
			{
				parameters.push_back(
					{urldecode(parameter.substr(a, b - a)),
					 urldecode(parameter.substr(b + 1, parameter.size() - (b + 1)))});
			}
			else if (a < parameter.size())
			{
				parameters.push_back({urldecode(parameter.substr(a, parameter.size() - a)), ""});
			}
		}
		return true;
	}
};

class HTTPRequest
{
private:
	int readPos;
	bool isValidChar(char input)
	{
		return (input >= 32);
	}
	bool checkNextChar(const char **begin, const char *end, char input)
	{
		if ((*begin != end) && (**begin == input))
		{
			(*begin)++;
			return true;
		}
		return false;
	}
	void checkNewLine(const char **begin, const char *end)
	{
		if ((*begin != end) && (**begin == '\n'))
		{
			(*begin)++;
		}
	}

	typedef struct
	{
		std::string name;
		std::string value;
	} HeaderEntry;

	std::map<std::string, std::string> cookies;
	void parseCookie(const std::string &s)
	{
		size_t start = 0;
		size_t sep = 0;
		for (size_t i = 0; i < s.length(); i++)
		{
			if ((s[i] == ' ') && (start == i))
				start++;
			else if ((s[i] == '=') && (sep <= start))
				sep = i;
			else if (s[i] == ';')
			{
				if (sep < start)
					return;

				auto name = s.substr(start, sep - start);
				auto val = s.substr(sep + 1, i - (sep + 1));
				cookies[name] = val;
				start = i + 1;
				sep = i + 1;
			}
		}
		if (sep > start)
		{
			auto name = s.substr(start, sep - start);
			auto val = s.substr(sep + 1, s.length() - (sep + 1));
			cookies[name] = val;
		}
	}

public:
	std::string method;
	std::string uri;
	std::string parameter;
	std::string version;
	std::vector<HeaderEntry> headers;
	bool keepAlive;
	HTTPRequest() : method(""), uri(""), parameter(""), version("")
	{
		keepAlive = false;
		readPos = 0;
	}

	std::string generate()
	{
		auto result = method + " " + uri;
		if (parameter != "")
			result += "?" + parameter;
		result += " " + version + "\r\n";
		for (size_t i = 0; i < headers.size(); i++)
		{
			result += headers[i].name + ": " + headers[i].value + "\r\n";
		}
		result += "\r\n";

		return result;
	}

	bool isValid()
	{
		return ((method == "CONNECT") || (method == "GET") || (method == "POST") || (method == "HEAD") || (method == "OPTIONS")) && ((version == "HTTP/1.0") || (version == "HTTP/1.1"));
	}

	std::string getCookie(std::string name)
	{
		if (cookies.find(name) != cookies.end())
			return cookies[name];
		return "";
	}

	bool headerContains(const std::string &headerName, const std::string &value)
	{
		std::string hn = headerName;
		std::transform(hn.begin(), hn.end(), hn.begin(), ::toupper);

		std::string v = value;
		std::transform(v.begin(), v.end(), v.begin(), ::toupper);
		for (size_t i = 0; i < headers.size(); i++)
		{
			std::string h = headers[i].name;
			std::transform(h.begin(), h.end(), h.begin(), ::toupper);
			if (h == hn)
			{
				auto s = headers[i].value;
				std::transform(s.begin(), s.end(), s.begin(), ::toupper);
				if (s.find(v, 0) != std::string::npos)
					return true;
			}
		}
		return false;
	}

	void updateHeader(const std::string &name, const std::string &value)
	{
		for (size_t i = 0; i < headers.size(); i++)
		{
			if (headers[i].name == name)
			{
				headers[i].value = value;
				return;
			}
		}

		headers.push_back({name, value});
	}

	void removeHeader(const std::string &name)
	{
		std::string hn = name;
		std::transform(hn.begin(), hn.end(), hn.begin(), ::toupper);
		for (size_t i = 0; i < headers.size(); i++)
		{
			std::string h = headers[i].name;
			std::transform(h.begin(), h.end(), h.begin(), ::toupper);
			if (h == hn)
			{
				headers.erase(headers.begin() + i);
				i--;
			}
		}
	}

	std::string getHeader(const std::string &headerName, int index = 0)
	{
		std::string hn = headerName;
		std::transform(hn.begin(), hn.end(), hn.begin(), ::toupper);

		for (size_t i = 0; i < headers.size(); i++)
		{
			std::string h = headers[i].name;
			std::transform(h.begin(), h.end(), h.begin(), ::toupper);
			if (h == hn)
			{
				if (index > 0)
				{
					index--;
					continue;
				}
				return headers[i].value;
			}
		}
		return "";
	}

	bool parse(const char *begin, const char *end)
	{
		method = "";
		uri = "";
		version = "";
		keepAlive = false;
		headers.clear();
		cookies.clear();
		std::string currentHeader = "";
		std::string currentValue = "";

		enum
		{
			Method,
			URI,
			URIParameter,
			Version,
			HeaderName,
			HeaderValue,
			End
		} state = Method;

		while (begin < end)
		{
			char input = *begin++;
			switch (state)
			{
			case Method:
				if (input == ' ')
				{
					state = URI;
					continue;
				}

				if (!isValidChar(input))
				{
					return false;
				}

				method += input;
				continue;

			case URI:
				if (input == '?')
				{
					state = URIParameter;
					continue;
				}
				if (input == ' ')
				{
					state = Version;
					readPos = 0;
					continue;
				}
				if (!isValidChar(input))
				{
					return false;
				}
				uri += input;
				continue;

			case URIParameter:
				if (input == ' ')
				{
					state = Version;
					readPos = 0;
					continue;
				}
				if (!isValidChar(input))
				{
					return false;
				}
				parameter += input;
				continue;

			case Version:
				if (input == '\r')
				{
					checkNewLine(&begin, end);
					state = HeaderName;
					continue;
				}

				if (!isValidChar(input))
				{
					return false;
				}

				version += input;
				continue;

			case HeaderName:
				if (input == '\r')
				{
					checkNewLine(&begin, end);
					state = End;
					continue;
				}

				if (input == ':')
				{
					if (!checkNextChar(&begin, end, ' '))
						return false;
					state = HeaderValue;
					continue;
				}

				if (!isValidChar(input))
				{
					return false;
				}

				currentHeader += input;
				continue;

			case HeaderValue:
				if (input == '\r')
				{
					checkNewLine(&begin, end);
					state = HeaderName;
					headers.push_back({currentHeader, currentValue});
					if (currentHeader == "Cookie")
						parseCookie(currentValue);
					currentHeader = "";
					currentValue = "";
					continue;
				}

				if (!isValidChar(input))
				{
					return false;
				}

				currentValue += input;
				continue;

			case End:
				break;
			}
		}

		uri = urldecode(uri);
		keepAlive = headerContains("Connection", "keep-alive");
		return true;
	}
};

struct HTTPPostEntry
{
	std::string name;
	const char *begin;
	const char *end;
};

class HTTPPostData
{
private:
	std::vector<HTTPPostEntry> entries;
	HTTPUrlencodedForm urlencodedForm;
	HTTPRequest *request;

	bool dataBeginsWith(const char *data, int dataLength, int dataOffset, const std::string &ct)
	{
		for (size_t i = 0; i < ct.length(); i++)
			if ((ct[i] != data[dataOffset + i]) || (dataOffset + (int)i >= dataLength))
			{
				return false;
			}

		return true;
	}

public:
	HTTPPostData(HTTPRequest *req) : request(req) {}

	bool parse(const char *data, int length)
	{
		auto ct = request->getHeader("Content-Type");

		if (ct == "application/x-www-form-urlencoded")
		{
			return urlencodedForm.parse(std::string(data, length));
		}

		if (ct.find("multipart/form-data; boundary=") != std::string::npos)
		{
			return false;

			/*
			ct.erase(ct.begin(), ct.begin() + 30);
			LOG_S(INFO) << "boundary: " << ct;
			int pos = 0;
			while (pos < length)
			{
				if (!dataBeginsWith(data, length, pos, ct))
				{
					return false;
				}

				pos+=ct.length();

				if (pos + 2 < length)
				{
					if ((data[pos] == '-') && (data[pos + 1] == '-'))
					{
						LOG_S(INFO) << pos << "+ 2 = " << length;
						return true;
					}

					if ((data[pos] != 13) || (data[pos + 1] != 10))
					{
						return false;
					}
				}

				auto contentDeposition = "Content-Disposition: form-data; ";
				if (!dataBeginsWith(data, length, pos, contentDeposition))
				{
					return false;
				}
			}*/
		}

		return false;
	}
};