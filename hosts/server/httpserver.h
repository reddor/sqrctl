#pragma once

#include "httprequest.h"
#include "netsocket.h"
#include <fstream>
#include <loguru.hpp>
#include <map>

class HTTPServerClient;

struct HTTPServerSettings {
    std::string webroot;
    bool mcp = false;
};

class HTTPServerClient : public WebServerSocket {
  private:
    bool skipSendFile = false;
    const HTTPServerSettings* settings;
    uint64_t lastActivity;
    size_t filelength = 0;
    std::ifstream* filestream;
    enum {
        GetRequest,
        GetBody,
        Closing,
        WebSocket,
    } state = GetRequest;
    uint8_t readBuffer[WRITEBUFFERSIZE];
    int readPos = 0;
    size_t bodyRemaining = 0;
    typedef struct {
        bool fin;
        bool RSV1;
        bool RSV2;
        bool RSV3;
        uint8_t opcode;
        bool masked;
        size_t length;
        uint8_t mask[4];
    } WebsocketFrame;
    enum { Ready, ReceivePacket } frameState = Ready;
    WebsocketFrame currentFrame;
    size_t framePos = 0;
    bool expectContinuation = false;
    std::string frameData = "";
    std::string wsData = "";
    void createWebsocketHeader(uint8_t opcode, uint64_t length);
    bool readWebsocketFrame(WebsocketFrame* header, int* headerSize);
    void parseWS();
    void sendFile();
    void createResponse(std::string mimetype, int64_t contentLength = -1);
    bool isFile(std::string file);
    bool isDirectory(std::string file);
    size_t getFileSize(std::string file);
    void processRequest();
    void parseRequest();
    void logRequest(const std::string& result);

  protected:
    HTTPRequest header;
    HTTPResponse response;
    std::string requestBody;
    const HTTPServerSettings& serverSettings() const {
        return *settings;
    }

    void sendContent(const std::string& mimetype, const std::string& data,
                     const std::string& result = "200 OK", bool _flush = true);
    void sendStatusCode(uint16_t code);
    void sendWS(std::string str, bool binary = false, bool flush = true);
    void sendWSPing();
    bool canWebsocket();
    bool upgradeWebsocket(bool flush = true);

    virtual void writeBufferFlushed();
    virtual void onSocketClosed();
    virtual void websocketMessage(std::string message);
    virtual bool urlHandler() {
        return false;
    }

    virtual void onData(void* data, int size);
    virtual void flush();

  public:
    HTTPServerClient(EventLoop* _parent, const HTTPServerSettings* _settings, SocketHandle _socket, sockaddr*,
                     SocketLength)
        : WebServerSocket(_parent, _socket), settings(_settings) {
        state = GetRequest;
        filestream = nullptr;
        memset(readBuffer, 0, sizeof(readBuffer));
        lastActivity = getMicroseconds();
        memset(&currentFrame, 0, sizeof(currentFrame));
    }
    ~HTTPServerClient() {
        if (filestream) {
            filestream->close();
            delete filestream;
        }
        filestream = 0;
    }

    void checkTimeout() {
        if (getSocket() == invalidSocket)
            return;

        uint64_t diff = getMicroseconds() - lastActivity;

        if (state == WebSocket) {
            if (diff > 30 * 1000 * 1000) {
                sendWSPing();
                lastActivity = getMicroseconds();
            }

            return;
        }

        if (diff > 15 * 1000 * 1000) {
            // LOG_S(INFO) << "Connection timeout (webinterface)";
            closeSocket("Connection timeout (webinterface)");
        }
    }
};
