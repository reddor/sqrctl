#include "httpserver.h"
#include <sys/stat.h>
#include <arpa/inet.h>
#include "tinysha1.h"
#include "mainconfig.h"

GLOBALFLAG(logHttpRequests, false, "logHttpRequests", false)

std::string processHandshake(std::string input)
{
	auto tmp = input + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
	char base64[SHA1_BASE64_SIZE];
	sha1(tmp.c_str()).finalize().print_base64(base64);
	return std::string(base64);
}

void HTTPServerClient::createWebsocketHeader(uint8_t opcode, uint64_t length)
{
	uint8_t header[10];
	int headerSize = 2;
	header[0] = (uint8_t)(128 + (opcode & 15));
	if (length < 126)
	{
		header[1] = (uint8_t)length;
	}
	else if (length < 65536)
	{
		header[1] = 126;
		header[2] = (uint8_t)(length >> 8);
		header[3] = (uint8_t)(length);
		headerSize = 4;
	}
	else
	{
		headerSize = 10;
		header[1] = 127;
		header[2] = (uint8_t)(length >> 56);
		header[3] = (uint8_t)(length >> 48);
		header[4] = (uint8_t)(length >> 40);
		header[5] = (uint8_t)(length >> 32);
		header[6] = (uint8_t)(length >> 24);
		header[7] = (uint8_t)(length >> 16);
		header[8] = (uint8_t)(length >> 8);
		header[9] = (uint8_t)(length);
	}
	write(&header[0], headerSize, false);
}

void HTTPServerClient::sendWS(std::string str, bool binary, bool flush)
{
	createWebsocketHeader(binary ? 2 : 1, str.length());
	if (!str.empty())
		write((void *)str.data(), (int)std::min(str.length(), (size_t)INT_MAX), flush);
}

void HTTPServerClient::sendWSPing()
{
	const std::string str = "ping";
	createWebsocketHeader(0x9, str.length());
	write((void *)str.c_str(), (int)str.length(), true);
}

bool HTTPServerClient::readWebsocketFrame(WebsocketFrame *header, int *headerSize)
{
	if (readPos < 2)
		return false;

	header->fin = (readBuffer[0] & 128) != 0;
	header->RSV1 = (readBuffer[0] & 64) != 0;
	header->RSV2 = (readBuffer[0] & 32) != 0;
	header->RSV3 = (readBuffer[0] & 16) != 0;
	header->opcode = (uint8_t)(readBuffer[0] & 15);
	header->masked = (readBuffer[1] & 128) != 0;
	header->length = (uint8_t)(readBuffer[1] & 127);

	if (header->length == 126)
	{
		if (readPos < 4)
			return false;
		header->length = readBuffer[3] + readBuffer[2] * 256;
		*headerSize = 4;
	}
	else if (header->length == 127)
	{
		if (readPos < 10)
			return false;
		header->length =
			readBuffer[9] +
			readBuffer[8] * 0x100 +
			readBuffer[7] * 0x10000 +
			readBuffer[6] * 0x1000000 +
			readBuffer[5] * 0x100000000 +
			readBuffer[4] * 0x10000000000 +
			readBuffer[3] * 0x1000000000000 +
			readBuffer[2] * 0x100000000000000;
		*headerSize = 10;
	}
	else
	{
		*headerSize = 2;
	}

	if (header->masked)
	{
		if (readPos < *headerSize + 4)
			return false;
		header->mask[0] = readBuffer[*headerSize];
		header->mask[1] = readBuffer[*headerSize + 1];
		header->mask[2] = readBuffer[*headerSize + 2];
		header->mask[3] = readBuffer[*headerSize + 3];
		*headerSize += 4;
	}

	return true;
}

void HTTPServerClient::parseWS()
{
	int offset = 0;

	switch (frameState)
	{
	case Ready:
		if (!readWebsocketFrame(&currentFrame, &offset))
			return;

		if (currentFrame.length > 1024 * 1024)
		{
			closeSocket("HTTPServerClient::parseWS; frame too large");
			return;
		}
		frameData.resize(currentFrame.length);

		framePos = std::min((size_t)(readPos - offset), currentFrame.length);
		for (size_t i = 0; i < framePos; i++)
		{
			frameData[i] = (char)readBuffer[offset + i];
		}

		if (framePos == currentFrame.length)
		{
			// full packet and nothing else in queue
			readPos = 0;
		}
		else if ((size_t)(readPos - offset) > currentFrame.length)
		{
			// full packet and another frame in queue
			memmove(&readBuffer[0], &readBuffer[readPos - offset], (readPos - offset) - currentFrame.length);
			offset = 0;
		}
		else
		{
			// incomplete packet
			frameState = ReceivePacket;
			return;
		}

		break;
	case ReceivePacket:
	{
		int framePos2 = std::min(readPos, (int)(currentFrame.length - framePos));
		for (int i = 0; i < framePos2; i++)
		{
			frameData[framePos + i] = (char)readBuffer[offset + i];
		}
		framePos += framePos2;
		if (framePos == currentFrame.length)
		{
			// full packet and nothing else in queue
			readPos = 0;
		}
		else if ((size_t)(readPos - offset) > currentFrame.length)
		{
			// full packet and another frame in queue
			memmove(&readBuffer[0], &readBuffer[readPos - offset], (readPos - offset) - currentFrame.length);
			offset = 0;
		}
		else
		{
			// still incomplete
			return;
		}

		break;
	}
	}

	for (size_t i = 0; i < currentFrame.length; i++)
	{
		frameData[i] = (char)(frameData[i] ^ currentFrame.mask[i & 3]);
	}

	switch (currentFrame.opcode)
	{
	case 0:
		// continuation frame
		if (!expectContinuation)
		{
			closeSocket("HTTPServerClient::parseWS; expectContinuation");
			return;
		}
		wsData += frameData;
		frameData = "";

		if (wsData.length() > 1024 * 1024)
		{
			closeSocket("HTTPServerClient::parseWS; wsData too large");
			wsData = "";
		}

		if (currentFrame.fin)
		{
			expectContinuation = false;
			websocketMessage(wsData);
			wsData = "";
		}
		break;

	case 1:
	case 2:
		// text / binary
		if (expectContinuation)
		{
			closeSocket("HTTPServerClient::parseWS; expectContinuation");
			return;
		}

		if (!currentFrame.fin)
		{
			wsData = frameData;
			frameData = "";
			expectContinuation = true;
		}
		else
		{
			websocketMessage(frameData);
			frameData = "";
		}
		break;

	case 8:
		// terminate
		createWebsocketHeader(currentFrame.opcode, frameData.length());
		write((void *)frameData.c_str(), (int)frameData.length(), true);
		closeSocket("HTTPServerClient::parseWS; terminate");
		return;

	case 9:
		// ping
		createWebsocketHeader(10, frameData.length());
		write((void *)frameData.c_str(), (int)frameData.length(), true);
		return;

	case 10:
		// pong
		return;

	default:
		// unknown frame opcode
		closeSocket("HTTPServerClient::parseWS; unknown frame opcode");
		return;
	}
}

void HTTPServerClient::sendFile()
{
	if (filestream == nullptr)
	{
		if (extrabuffer.length() > 0)
		{
			skipSendFile = true;
			while ((bytesInWritebuffer() < WRITEBUFFERSIZE) && (getSocket() != INVALID_SOCKET) && (extrabuffer.length() > 0))
			{
				int s = std::min((int)extrabuffer.length(), (int)WRITEBUFFERSIZE - (int)bytesInWritebuffer());
				if (s == 0)
					break;
				auto buffer = getWriteBuffer(s);
				if (buffer == nullptr)
					break;

				memcpy(buffer, &extrabuffer[0], s);
				extrabuffer = extrabuffer.substr(s);
				flush();
			}

			flush();
			skipSendFile = false;
		}

		return;
	}

	skipSendFile = true;
	while (filestream && (bytesInWritebuffer() < WRITEBUFFERSIZE) && (getSocket() != INVALID_SOCKET) && ((int)filelength > (int)filestream->tellg()))
	{
		int s = std::min((int)filelength - (int)filestream->tellg(), WRITEBUFFERSIZE - bytesInWritebuffer());
		if (s == 0)
			break;
		auto buffer = getWriteBuffer(s);
		if (buffer == nullptr)
			break;

		filestream->read((char *)buffer, s);
		flush();
	}

	if (filestream && (((int)filelength <= (int)filestream->tellg()) || (getSocket() == INVALID_SOCKET)))
	{
		delete filestream;
		filestream = nullptr;
	}

	skipSendFile = false;
}

void HTTPServerClient::createResponse(std::string mimetype, int64_t contentLength)
{
	response.addHeader("Server", "bondixd");
	response.addHeader("Content-Security-Policy", "default-src 'self' 'unsafe-inline' 'unsafe-eval'");
	response.addHeader("X-Frame-Options", "DENY");
	response.addHeader("X-Content-Type-Options", "nosniff");
	response.addHeader("Referrer-Policy", "no-referrer");

	if (mimetype != "")
		response.addHeader("Content-Type", mimetype);
	if (header.keepAlive)
		response.addHeader("Connection", "keep-alive");

	if (contentLength >= 0)
		response.addHeader("Content-Length", std::to_string(contentLength));
}

void HTTPServerClient::logRequest(const std::string &result)
{
	if (GlobalFlag::logHttpRequests::isSet)
	{
		// get remote address from socket
		sockaddr_in addr;
		socklen_t len = sizeof(addr);
		getpeername(getFd(), (sockaddr *)&addr, &len);
		char ip[INET_ADDRSTRLEN];
		inet_ntop(AF_INET, &addr.sin_addr, ip, INET_ADDRSTRLEN);

		if (result == "")
			LOG_S(INFO) << "[http] " << ip << " " << header.method << " " << header.uri << " " << header.version;
		else
			LOG_S(INFO) << "[http] " << ip << " " << header.method << " " << header.uri << " " << header.version << " > " << result;
	}
}

void HTTPServerClient::sendContent(const std::string &mimetype, const std::string &data, const std::string &result, bool _flush)
{
	logRequest(result);
	createResponse(mimetype, data.length());
	std::string out = response.build(result);
	if (header.method != "HEAD")
	{
		out += data;
	}

	auto s = write((void *)out.c_str(), (int)out.length(), _flush);
	if (s < (int)out.length())
	{
		extrabuffer = out.substr(s);
		sendFile();
	}
}

void HTTPServerClient::sendStatusCode(uint16_t code)
{
	std::string title = std::to_string(code) + " Error";
	std::string description = "No info available";

	HTTPResponse::getHTTPStatusCode(code, title, description);

	std::string host = "Bondix Server";

	std::string response = "<!DOCTYPE html>\n<html><head><title>" + title + "</title></head><body><h1>" + title + "</h1><p>" + description + "</p><hr><i>" + host + "</i></body></html>";
	sendContent("text/html", response, std::to_string(code) + " " + title, true);
}

bool HTTPServerClient::isFile(std::string file)
{
	struct stat buffer;
	if (stat(file.c_str(), &buffer) != 0)
		return false;
	return S_ISREG(buffer.st_mode);
}

bool HTTPServerClient::isDirectory(std::string file)
{
	struct stat buffer;
	if (stat(file.c_str(), &buffer) != 0)
		return false;
	return S_ISDIR(buffer.st_mode);
}

size_t HTTPServerClient::getFileSize(std::string file)
{
	struct stat buffer;
	if (stat(file.c_str(), &buffer) != 0)
		return 0;
	return buffer.st_size;
}

void HTTPServerClient::processRequest()
{
	logRequest("");

	if ((header.version != "HTTP/1.0") && ((header.version != "HTTP/1.1") || (header.getHeader("Host") == "")))
	{
		sendStatusCode(400);
		return;
	}

	if ((header.method != "GET") && (header.method != "HEAD") && (header.method != "POST") && (header.method != "OPTIONS"))
	{
		sendStatusCode(405);
		return;
	}

	std::string targetFile = "";
	bool isPost = header.method == "POST";

	if (isPost)
	{
		if (header.getHeader("Content-Length") == "")
		{
			sendStatusCode(400);
			return;
		}
	}

	if (urlHandler())
	{
		return;
	}

	if ((header.method == "POST") || (header.method == "OPTIONS"))
	{
		sendStatusCode(405);
		return;
	}

	if (!HTTPResponse::urlPathToAbsolutePath(header.uri, settings->webroot, targetFile))
	{
		sendStatusCode(400);
		return;
	}

	if (targetFile.find("/../") != std::string::npos)
	{
		sendStatusCode(500);
		return;
	}

	if (isDirectory(targetFile))
	{
		if (targetFile.find_last_of('/') != targetFile.length() - 1)
		{
			response.addHeader("Location", header.uri + "/");
			sendStatusCode(301);
			return;
		}

		targetFile += "index.html";
	}

	if (!isFile(targetFile))
	{
		sendStatusCode(404);
		return;
	}

	if (filestream)
	{
		delete filestream;
		filestream = nullptr;
	}

	filestream = new std::ifstream(targetFile.c_str(), std::ifstream::in | std::ifstream::binary);
	if (filestream->fail())
	{
		sendStatusCode(403);
		delete filestream;
		filestream = nullptr;
		return;
	}
	filelength = getFileSize(targetFile);

	createResponse(HTTPResponse::getMimeType(targetFile), filelength);
	std::string out = response.build("200 OK");
	write((void *)out.c_str(), (int)out.length(), false);
	sendFile();
}

void HTTPServerClient::parseRequest()
{
	switch (state)
	{
	case GetRequest:
		if (readPos >= WRITEBUFFERSIZE)
		{
			sendStatusCode(400);
			closeSocket("HTTPServerClient::parseRequest; request too large");
			break;
		}

		for (int i = 0; i < readPos - 3; i++)
		{
			if ((readBuffer[i] == '\r') && (readBuffer[i + 1] == '\n') && (readBuffer[i + 2] == '\r') && (readBuffer[i + 3] == '\n'))
			{
				if (header.parse((const char *)&readBuffer[0], (const char *)&readBuffer[i + 4]) && header.isValid())
				{
					response.clear(header.version);
					extrabuffer = "";
					try
					{
						processRequest();
						if (state == RawMode)
						{
							if (i + 4 < readPos)
								rawHandler(&readBuffer[i + 4], readPos - (i + 4));
							return;
						}
					}
					catch (...)
					{
						sendStatusCode(500);
						closeSocket("HTTPServerClient::parseRequest; invalid request");
						break;
					}
					auto s = header.getHeader("Content-Length");
					if (s != "")
						try
						{
							requestContentLength = std::stoi(s);
							if (state == GetRequest)
								state = GetBody;
						}
						catch (...)
						{
							requestContentLength = 0;
						}
					else
						requestContentLength = 0;
				}
				else
				{
					sendStatusCode(400);
					closeSocket("HTTPServerClient::parseRequest; invalid request");
					break;
				}

				if (readPos > i + 4)
				{
					memmove(&readBuffer[0], &readBuffer[i + 4], readPos - (i + 4));
					readPos -= i + 4;
				}
				else
					readPos = 0;

				if (state == GetBody)
				{
					if (requestContentLength > WRITEBUFFERSIZE)
					{
						sendStatusCode(400);
						closeSocket("HTTPServerClient::parseRequest; request body too large");
						break;
					}
					else // check body immediately, else we might ignore data we already received
						parseRequest();
				}
				break;
			}
		}
		break;

	case GetBody:
		if (readPos >= requestContentLength)
		{
			auto postData = std::string(&readBuffer[0], &readBuffer[requestContentLength]);
			postHandler(postData);

			if (readPos > requestContentLength)
			{
				memmove(&readBuffer[0], &readBuffer[requestContentLength], requestContentLength);
				readPos -= requestContentLength;
			}
			else
				readPos = 0;
			state = GetRequest;
		}
		break;
	case WebSocket:
	{
		parseWS();
		break;
	}
	default:
		LOG_S(ERROR) << "bad state in websocket http client";
		break;
	}
}

void HTTPServerClient::onSocketClosed()
{
	if (filestream)
	{
		filestream->close();
		delete filestream;
		filestream = nullptr;
	}
	delayedFree();
}

void HTTPServerClient::websocketMessage(std::string message)
{
	LOG_S(INFO) << message;
}

bool HTTPServerClient::canWebsocket()
{
	return ((header.method == "GET") && (header.version == "HTTP/1.1") && (header.headerContains("Connection", "Upgrade") && (header.headerContains("Upgrade", "WebSocket"))));
}

bool HTTPServerClient::upgradeWebsocket(bool flush)
{
	auto ver = header.getHeader("Sec-WebSocket-Version");
	if ((!canWebsocket()) || ((ver != "13") && (ver != "8") && (ver != "7")))
	{
		sendStatusCode(405);
		return false;
	}
	response.addHeader("Upgrade", "WebSocket");
	response.addHeader("Connection", "Upgrade");

	response.addHeader("Sec-WebSocket-Accept", processHandshake(header.getHeader("Sec-WebSocket-Key")));
	createResponse("");
	std::string out = response.build("101 Switching protocols");
	write((void *)out.c_str(), (int)out.length(), flush);
	state = WebSocket;
	frameState = Ready;
	frameData = "";
	wsData = "";
	logRequest("101 Switching protocols");
	return true;
}

void HTTPServerClient::onData(void *data, int size)
{
	lastActivity = getMicroseconds();
	if (state == RawMode)
	{
		rawHandler(data, size);
		return;
	}

	auto blockSize = std::min(size, WRITEBUFFERSIZE - readPos);
	memcpy(&readBuffer[readPos], data, blockSize);
	readPos += blockSize;
	try
	{
		parseRequest();
	}
	catch (const std::exception &e)
	{
		LOG_S(ERROR) << "Error handling http request: " << e.what() << '\n';
	}
}

void HTTPServerClient::writeBufferFlushed()
{
	if (!skipSendFile)
		sendFile();
}

void HTTPServerClient::flush()
{
	lastActivity = getMicroseconds();
	EpollWebServerSocket::flush();
	if ((bytesInWritebuffer() == 0) && (!header.keepAlive) && (state != WebSocket) && (state != RawMode))
		closeSocket("HTTPServerClient::flush; no data to send and no keep-alive");
}

void HTTPServerListener::clientAccept(EPollHandle clientSocket, sockaddr *addr, socklen_t len, bool)
{
	new HTTPServerClient(getThread(), ((HTTPServerThread *)getThread())->getSettings(), clientSocket, addr, len);
}

HTTPServerThread::HTTPServerThread(HTTPServerSettings *_settings) : EPollThread("httpd thread"), settings(_settings)
{
}