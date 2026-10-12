#include "httpserver.h"
#include "mainconfig.h"
#include "tinysha1.h"
#include <charconv>
#include <climits>
#include <filesystem>

GLOBALFLAG(logHttpRequests, false, "logHttpRequests", false)

std::string processHandshake(std::string input) {
    auto tmp = input + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    char base64[SHA1_BASE64_SIZE];
    sha1(tmp.c_str()).finalize().print_base64(base64);
    return std::string(base64);
}

void HTTPServerClient::createWebsocketHeader(uint8_t opcode, uint64_t length) {
    uint8_t header[10];
    int headerSize = 2;
    header[0] = (uint8_t)(128 + (opcode & 15));
    if (length < 126) {
        header[1] = (uint8_t)length;
    } else if (length < 65536) {
        header[1] = 126;
        header[2] = (uint8_t)(length >> 8);
        header[3] = (uint8_t)(length);
        headerSize = 4;
    } else {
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

void HTTPServerClient::sendWS(std::string str, bool binary, bool flush) {
    createWebsocketHeader(binary ? 2 : 1, str.length());
    write(str.data(), (int)std::min(str.length(), (size_t)INT_MAX), flush);
}

void HTTPServerClient::sendWSPing() {
    const std::string str = "ping";
    createWebsocketHeader(0x9, str.length());
    write((void*)str.c_str(), (int)str.length(), true);
}

bool HTTPServerClient::readWebsocketFrame(WebsocketFrame* header, int* headerSize) {
    if (readPos < 2)
        return false;

    header->fin = (readBuffer[0] & 128) != 0;
    header->RSV1 = (readBuffer[0] & 64) != 0;
    header->RSV2 = (readBuffer[0] & 32) != 0;
    header->RSV3 = (readBuffer[0] & 16) != 0;
    header->opcode = (uint8_t)(readBuffer[0] & 15);
    header->masked = (readBuffer[1] & 128) != 0;
    header->length = (uint8_t)(readBuffer[1] & 127);

    if (header->length == 126) {
        if (readPos < 4)
            return false;
        header->length = readBuffer[3] + readBuffer[2] * 256;
        *headerSize = 4;
    } else if (header->length == 127) {
        if (readPos < 10)
            return false;
        uint64_t length = 0;
        for (int i = 2; i < 10; ++i)
            length = (length << 8) | readBuffer[i];
        header->length = static_cast<size_t>(std::min<uint64_t>(length, 1024 * 1024 + 1));
        *headerSize = 10;
    } else {
        *headerSize = 2;
    }

    if (header->masked) {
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

void HTTPServerClient::parseWS() {
    constexpr size_t limit = 1024 * 1024;
    while (getSocket() != invalidSocket) {
        if (frameState == Ready) {
            int headerSize = 0;
            if (!readWebsocketFrame(&currentFrame, &headerSize))
                return;
            auto& f = currentFrame;
            if (!f.masked || f.RSV1 || f.RSV2 || f.RSV3 || f.length > limit ||
                (f.opcode >= 8 && (!f.fin || f.length > 125)) ||
                (f.opcode != 0 && f.opcode != 1 && f.opcode != 8 && f.opcode != 9 && f.opcode != 10) ||
                (f.opcode == 0 && !expectContinuation) || (f.opcode == 1 && expectContinuation)) {
                closeSocket("invalid WebSocket frame");
                return;
            }
            readPos -= headerSize;
            memmove(readBuffer, readBuffer + headerSize, readPos);
            frameData.resize(f.length);
            framePos = 0;
            frameState = ReceivePacket;
        }
        size_t count = std::min(static_cast<size_t>(readPos), currentFrame.length - framePos);
        for (size_t i = 0; i < count; ++i)
            frameData[framePos + i] = readBuffer[i] ^ currentFrame.mask[(framePos + i) & 3];
        framePos += count;
        readPos -= static_cast<int>(count);
        memmove(readBuffer, readBuffer + count, readPos);
        if (framePos != currentFrame.length)
            return;
        frameState = Ready;
        switch (currentFrame.opcode) {
        case 0:
        case 1:
            if (frameData.size() > limit - wsData.size()) {
                closeSocket("WebSocket message too large");
                return;
            }
            wsData += frameData;
            expectContinuation = !currentFrame.fin;
            if (currentFrame.fin) {
                auto message = std::move(wsData);
                wsData.clear();
                websocketMessage(std::move(message));
            }
            break;
        case 8:
            if (frameData.size() != 1) {
                createWebsocketHeader(8, frameData.size());
                write(frameData.data(), static_cast<int>(frameData.size()), true);
            }
            closeSocket("WebSocket close");
            return;
        case 9:
            createWebsocketHeader(10, frameData.size());
            write(frameData.data(), static_cast<int>(frameData.size()), true);
            break;
        case 10:
            break;
        }
        frameData.clear();
        if (!readPos)
            return;
    }
}

void HTTPServerClient::sendFile() {
    if (!filestream || skipSendFile)
        return;
    skipSendFile = true;
    while (filestream && filelength && bytesInWritebuffer() < WRITEBUFFERSIZE &&
           getSocket() != invalidSocket) {
        auto count = static_cast<int>(
            std::min(filelength, static_cast<size_t>(WRITEBUFFERSIZE - bytesInWritebuffer())));
        auto* buffer = getWriteBuffer(count);
        if (!buffer)
            break;
        filestream->read(static_cast<char*>(buffer), count);
        if (filestream->gcount() != count) {
            closeSocket("file read failed");
            break;
        }
        filelength -= count;
        flush();
    }
    if (filestream && !filelength) {
        delete filestream;
        filestream = nullptr;
    }
    skipSendFile = false;
    if (!filestream)
        flush(); // Also sends headers for an empty file.
}

void HTTPServerClient::createResponse(std::string mimetype, int64_t contentLength) {
    response.addHeader("Server", "sqrctl");
    response.addHeader("Content-Security-Policy", "default-src 'self' 'unsafe-inline' 'unsafe-eval'; "
                                                  "connect-src 'self' ws: wss:; worker-src 'self' blob:");
    response.addHeader("X-Frame-Options", "DENY");
    response.addHeader("X-Content-Type-Options", "nosniff");
    response.addHeader("Referrer-Policy", "no-referrer");

    if (mimetype != "")
        response.addHeader("Content-Type", mimetype);
    if (header.keepAlive && state != WebSocket)
        response.addHeader("Connection", "keep-alive");

    if (contentLength >= 0)
        response.addHeader("Content-Length", std::to_string(contentLength));
}

void HTTPServerClient::logRequest(const std::string& result) {
    if (GlobalFlag::logHttpRequests::isSet) {
        // get remote address from socket
        sockaddr_in addr;
        SocketLength len = sizeof(addr);
        getpeername(getFd(), (sockaddr*)&addr, &len);
        char ip[INET_ADDRSTRLEN];
        inet_ntop(AF_INET, &addr.sin_addr, ip, INET_ADDRSTRLEN);

        if (result == "")
            LOG_S(INFO) << "[http] " << ip << " " << header.method << " " << header.uri << " "
                        << header.version;
        else
            LOG_S(INFO) << "[http] " << ip << " " << header.method << " " << header.uri << " "
                        << header.version << " > " << result;
    }
}

void HTTPServerClient::sendContent(const std::string& mimetype, const std::string& data,
                                   const std::string& result, bool _flush) {
    logRequest(result);
    createResponse(mimetype, data.length());
    std::string out = response.build(result);
    if (header.method != "HEAD") {
        out += data;
    }

    write(out.data(), static_cast<int>(out.size()), _flush);
}

void HTTPServerClient::sendStatusCode(uint16_t code) {
    std::string title = std::to_string(code) + " Error";
    std::string description = "No info available";

    HTTPResponse::getHTTPStatusCode(code, title, description);

    std::string host = "SQRCTL Server";

    std::string response = "<!DOCTYPE html>\n<html><head><title>" + title + "</title></head><body><h1>" +
                           title + "</h1><p>" + description + "</p><hr><i>" + host + "</i></body></html>";
    sendContent("text/html", response, std::to_string(code) + " " + title, true);
}

bool HTTPServerClient::isFile(std::string file) {
    return std::filesystem::is_regular_file(file);
}
bool HTTPServerClient::isDirectory(std::string file) {
    return std::filesystem::is_directory(file);
}
size_t HTTPServerClient::getFileSize(std::string file) {
    return std::filesystem::file_size(file);
}

void HTTPServerClient::processRequest() {
    logRequest("");

    if ((header.version != "HTTP/1.0") &&
        ((header.version != "HTTP/1.1") || (header.getHeader("Host") == ""))) {
        sendStatusCode(400);
        return;
    }

    if ((header.method != "GET") && (header.method != "HEAD") && (header.method != "POST") &&
        (header.method != "OPTIONS") && (header.method != "DELETE")) {
        sendStatusCode(405);
        return;
    }

    std::string targetFile = "";
    bool isPost = header.method == "POST";

    if (isPost) {
        if (header.getHeader("Content-Length") == "") {
            sendStatusCode(400);
            return;
        }
    }

    if (urlHandler()) {
        return;
    }

    if ((header.method == "POST") || (header.method == "OPTIONS") || (header.method == "DELETE")) {
        sendStatusCode(405);
        return;
    }

    if (settings->webroot.empty()) {
        sendStatusCode(404);
        return;
    }

    if (!HTTPResponse::urlPathToAbsolutePath(header.uri, settings->webroot, targetFile)) {
        sendStatusCode(400);
        return;
    }

    if (targetFile.find("/../") != std::string::npos) {
        sendStatusCode(500);
        return;
    }

    if (isDirectory(targetFile) && !HTTPResponse::urlPathToAbsolutePath(
                                       header.uri + (header.uri.back() == '/' ? "" : "/") + "index.html",
                                       settings->webroot, targetFile)) {
        sendStatusCode(400);
        return;
    }

    if (!isFile(targetFile)) {
        sendStatusCode(404);
        return;
    }

    if (filestream) {
        delete filestream;
        filestream = nullptr;
    }

    filestream = new std::ifstream(targetFile.c_str(), std::ifstream::in | std::ifstream::binary);
    if (filestream->fail()) {
        sendStatusCode(403);
        delete filestream;
        filestream = nullptr;
        return;
    }
    filelength = getFileSize(targetFile);

    createResponse(HTTPResponse::getMimeType(targetFile), filelength);
    std::string out = response.build("200 OK");
    write((void*)out.c_str(), (int)out.length(), false);
    if (header.method == "HEAD") {
        delete filestream;
        filestream = nullptr;
        flush();
    } else
        sendFile();
}

void HTTPServerClient::parseRequest() {
    if (state == Closing) {
        readPos = 0;
        return;
    }
    if (state == WebSocket) {
        parseWS();
        return;
    }
    if (state == GetBody) {
        auto count = std::min(bodyRemaining, static_cast<size_t>(readPos));
        requestBody.append(reinterpret_cast<const char*>(readBuffer), count);
        bodyRemaining -= count;
        readPos -= static_cast<int>(count);
        memmove(readBuffer, readBuffer + count, readPos);
        if (!bodyRemaining) {
            state = GetRequest;
            processRequest();
            requestBody.clear();
        }
        return;
    }
    for (int i = 0; i + 3 < readPos; ++i) {
        if (std::memcmp(readBuffer + i, "\r\n\r\n", 4) != 0)
            continue;
        if (!header.parse(reinterpret_cast<const char*>(readBuffer),
                          reinterpret_cast<const char*>(readBuffer + i + 4)) ||
            !header.isValid() || filestream) {
            closeSocket("invalid or overlapping HTTP request");
            return;
        }
        response.clear(header.version);
        // Never accept ambiguous framing. Only MCP POSTs consume a body; all
        // other routes retain the original body-free HTTP behavior.
        size_t length = 0;
        bool invalid = false;
        std::map<std::string, unsigned> counts;
        for (const auto& entry : header.headers) {
            auto name = entry.name;
            std::transform(name.begin(), name.end(), name.begin(),
                           [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
            if (++counts[name] > 1 && (name == "content-length" || name == "transfer-encoding" ||
                                      name == "host" || name == "origin" || name == "mcp-protocol-version" ||
                                      name == "content-type"))
                invalid = true;
        }
        auto contentLength = header.getHeader("Content-Length");
        if (counts.contains("content-length")) {
            auto parsed =
                std::from_chars(contentLength.data(), contentLength.data() + contentLength.size(), length);
            invalid |= parsed.ec != std::errc() || parsed.ptr != contentLength.data() + contentLength.size();
        }
        const bool mcpPost = settings->mcp && header.uri == "/mcp" && header.method == "POST";
        if (invalid || counts.contains("transfer-encoding") || (!mcpPost && length)) {
            state = Closing;
            header.keepAlive = false;
            sendStatusCode(400);
            return;
        }
        if (length > 1024 * 1024) {
            state = Closing;
            header.keepAlive = false;
            sendStatusCode(413);
            return;
        }
        if (!header.getHeader("Expect").empty()) {
            state = Closing;
            header.keepAlive = false;
            sendStatusCode(417);
            return;
        }
        readPos -= i + 4;
        memmove(readBuffer, readBuffer + i + 4, readPos);
        requestBody.clear();
        bodyRemaining = length;
        if (length) {
            state = GetBody;
            parseRequest();
        } else
            processRequest();
        return;
    }
    if (readPos >= WRITEBUFFERSIZE)
        closeSocket("HTTP headers too large");
}

void HTTPServerClient::onSocketClosed() {
    if (filestream) {
        filestream->close();
        delete filestream;
        filestream = nullptr;
    }
    delayedFree();
}

void HTTPServerClient::websocketMessage(std::string message) {
    LOG_S(INFO) << message;
}

bool HTTPServerClient::canWebsocket() {
    return (
        (header.method == "GET") && (header.version == "HTTP/1.1") &&
        (header.headerContains("Connection", "Upgrade") && (header.headerContains("Upgrade", "WebSocket"))));
}

bool HTTPServerClient::upgradeWebsocket(bool flush) {
    auto ver = header.getHeader("Sec-WebSocket-Version");
    if (!canWebsocket() || ver != "13" || header.getHeader("Sec-WebSocket-Key").size() != 24) {
        sendStatusCode(405);
        return false;
    }
    response.addHeader("Upgrade", "WebSocket");
    response.addHeader("Connection", "Upgrade");

    response.addHeader("Sec-WebSocket-Accept", processHandshake(header.getHeader("Sec-WebSocket-Key")));
    state = WebSocket;
    createResponse("");
    std::string out = response.build("101 Switching protocols");
    write((void*)out.c_str(), (int)out.length(), flush);
    state = WebSocket;
    frameState = Ready;
    frameData = "";
    wsData = "";
    logRequest("101 Switching protocols");
    return true;
}

void HTTPServerClient::onData(void* data, int size) {
    lastActivity = getMicroseconds();
    auto* input = static_cast<const uint8_t*>(data);
    try {
        while (size > 0 && getSocket() != invalidSocket) {
            int count = std::min(size, WRITEBUFFERSIZE - readPos);
            if (!count) {
                closeSocket("receive buffer full");
                return;
            }
            memcpy(readBuffer + readPos, input, count);
            readPos += count;
            input += count;
            size -= count;
            int previous;
            do {
                previous = readPos;
                parseRequest();
            } while (readPos && readPos < previous && getSocket() != invalidSocket);
        }
    } catch (const std::exception& e) {
        LOG_S(ERROR) << "HTTP client: " << e.what();
        closeSocket("invalid request");
    }
}

void HTTPServerClient::writeBufferFlushed() {
    if (!skipSendFile)
        sendFile();
}

void HTTPServerClient::flush() {
    lastActivity = getMicroseconds();
    WebServerSocket::flush();
    if ((bytesInWritebuffer() == 0) && !filestream && (!header.keepAlive) && (state != WebSocket))
        closeSocket("HTTPServerClient::flush; no data to send and no keep-alive");
}
