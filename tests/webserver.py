"""Real TCP tests for the native server; Python standard library only.

Run through CTest or: python tests/webserver.py path/to/sqrctl_webserver
"""
import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import struct
import subprocess
import sys
import tempfile
import time


def request(method, params=None, request_id=None):
    return {"v": 1, "kind": "request", "requestId": request_id or os.urandom(8).hex(),
            "method": method, "params": params or {}}


def frame(data, opcode=1, fin=True, masked=True):
    if isinstance(data, str):
        data = data.encode()
    length = len(data)
    tag = 0x80 if masked else 0
    header = bytes([(0x80 if fin else 0) | opcode])
    if length < 126:
        header += bytes([tag | length])
    elif length < 65536:
        header += bytes([tag | 126]) + struct.pack("!H", length)
    else:
        header += bytes([tag | 127]) + struct.pack("!Q", length)
    mask = b"abcd" if masked else b""
    return header + mask + bytes(c ^ mask[i % 4] if masked else c for i, c in enumerate(data))


class Client:
    def __init__(self, port, initial=None, origin=None):
        self.socket = socket.create_connection(("127.0.0.1", port), timeout=5)
        self.buffer = b""
        self.events = []
        key = base64.b64encode(os.urandom(16)).decode()
        origin_header = f"Origin: {origin}\r\n" if origin else ""
        handshake = (f"GET /sqrctl HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n"
                     f"{origin_header}"
                     f"Upgrade: websocket\r\nConnection: Upgrade\r\n"
                     f"Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {key}\r\n\r\n").encode()
        self.socket.sendall(handshake + (frame(json.dumps(initial)) if initial else b""))
        while b"\r\n\r\n" not in self.buffer:
            self.buffer += self.socket.recv(8192)
        headers, self.buffer = self.buffer.split(b"\r\n\r\n", 1)
        assert headers.startswith(b"HTTP/1.1 101"), headers
        accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest())
        assert b"Sec-WebSocket-Accept: " + accept in headers

    def read(self, count):
        while len(self.buffer) < count:
            chunk = self.socket.recv(max(8192, count - len(self.buffer)))
            if not chunk:
                raise EOFError("Server closed the connection")
            self.buffer += chunk
        result, self.buffer = self.buffer[:count], self.buffer[count:]
        return result

    def receive(self):
        opcode, length = self.read(2)
        assert opcode & 0x80 and not length & 0x80
        if length == 126:
            length = struct.unpack("!H", self.read(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", self.read(8))[0]
        return opcode & 15, self.read(length)

    def response(self, request_id):
        while True:
            opcode, body = self.receive()
            assert opcode == 1, (opcode, body)
            message = json.loads(body)
            if message.get("requestId") == request_id:
                return message
            self.events.append(message)

    def call(self, method, params=None, ok=True):
        message = request(method, params)
        self.socket.sendall(frame(json.dumps(message)))
        result = self.response(message["requestId"])
        assert result["ok"] is ok, result
        return result.get("result") if ok else result["error"]

    def close(self):
        self.socket.close()


def run(executable):
    with tempfile.TemporaryDirectory(prefix="sqrctl-server-") as directory:
        root = Path(directory)
        www = root / "web"
        www.mkdir()
        (www / "index.html").write_text("<h1>SQRCTL server test</h1>")
        large = bytes(range(256)) * 16384
        (www / "large.bin").write_bytes(large)
        (www / "engine.wasm").write_bytes(b"\0asm")
        (www / "empty.txt").write_bytes(b"")
        (root / "secret.txt").write_text("outside webroot")
        symlinks = False
        try:
            (www / "linked").mkdir()
            (www / "linked" / "index.html").symlink_to(root / "secret.txt")
            symlinks = True
        except OSError:
            pass  # Windows may require Developer Mode for symlink creation.
        pack = root / "Drums" / "Kicks"
        pack.mkdir(parents=True)
        process = subprocess.Popen([executable, "--port", "0", "--webroot", str(www), "--sample-root",
                                    str(pack.parent), "--run-seconds", "12"],
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        clients = []
        try:
            line = process.stdout.readline()
            match = re.search(r"http://127.0.0.1:(\d+)", line)
            assert match, (line, process.stderr.read() if process.poll() is not None else "")
            port = int(match[1])
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            for target, expected in [("/", 200), ("/empty.txt", 200), ("/missing", 404), ("/../secret.txt", 400),
                                     ("/%2e%2e%5csecret.txt", 400), ("/C:%5csecret.txt", 400),
                                     ("/index.html%00.txt", 400)]:
                connection.request("GET", target)
                response = connection.getresponse()
                body = response.read()
                assert response.status == expected, (target, response.status, body)
                assert b"outside webroot" not in body
            if symlinks:
                connection.request("GET", "/linked/")
                response = connection.getresponse()
                assert response.status == 400
                response.read()
            connection.request("HEAD", "/large.bin")
            response = connection.getresponse()
            assert int(response.getheader("Content-Length")) == len(large)
            assert response.read() == b""
            connection.request("GET", "/large.bin")
            response = connection.getresponse()
            time.sleep(0.1)  # Exercise queued writes with a slow receiver.
            assert response.read() == large
            connection.request("GET", "/engine.wasm")
            response = connection.getresponse()
            assert response.getheader("Content-Type") == "application/wasm"
            response.read()
            connection.request("GET", "/sqrctl.config.json")
            config = json.loads(connection.getresponse().read())
            assert config == {"wsUrl": "/sqrctl", "localEngine": False}
            connection.close()

            initial = request("hello")
            first = Client(port, initial)
            clients.append(first)
            hello = first.response(initial["requestId"])
            assert hello["ok"]
            assert hello["result"]["midi"]["native"] is False
            unavailable = request("device.list")
            first.socket.sendall(frame(json.dumps(unavailable)))
            assert first.response(unavailable["requestId"])["error"]["code"] == "unavailable"
            second = Client(port)
            clients.append(second)
            assert hello["result"]["sampleUpload"] is True
            foreign = Client(port, origin="https://example.invalid")
            clients.append(foreign)
            assert foreign.call("hello")["sampleUpload"] is False
            wav = struct.pack("<4sI8sIHHIIHH4sIh", b"RIFF", 38, b"WAVEfmt ", 16,
                              1, 1, 48000, 96000, 2, 16, b"data", 2, 16384)
            assert hello["result"]["sampleLibrary"] and not foreign.call("hello")["sampleLibrary"]
            foreign.call("library.samples", {"action": "scan"}, ok=False)
            (root / "outside.wav").write_bytes(wav)
            if symlinks:
                (pack / "link.wav").symlink_to(root / "outside.wav")
            hit = pack / "Big Kick.WAV"
            hit.write_bytes(wav)
            (pack / "bad.wav").write_bytes(b"bad")

            def scan_samples():
                first.call("library.samples", {"action": "scan"})
                for _ in range(50):
                    page = first.call("library.samples", {"action": "list"})
                    if not page["scanning"]:
                        assert page["total"] == 1 and page["skipped"] == 1
                        return page["items"][0]
                    time.sleep(.01)
                raise AssertionError("Scan timed out")

            found = scan_samples()
            assert found["path"] == "Drums/Kicks/Big Kick.WAV" and found["frames"] == 1
            read = {**found, "action": "read", "offset": 0}
            assert first.call("library.samples", read)["hex"] == wav.hex()
            first.call("library.samples", {**read, "index": 200}, ok=False)
            foreign.call("library.samples", read, ok=False)
            hit.rename(pack / "renamed.wav")
            first.call("library.samples", read, ok=False)
            assert scan_samples()["id"] == found["id"]
            first.call("library.samples", read, ok=False)
            begin = {"offset": 0, "hex": wav[:32].hex(), "final": False}
            finish = {"offset": 32, "hex": wav[32:].hex(), "final": True}
            foreign.call("sample.upload", begin, ok=False)
            first.call("sample.upload", {**begin, "offset": 0.1}, ok=False)
            first.call("sample.upload", {**begin, "hex": "gg"}, ok=False)
            assert first.call("sample.upload", begin) == {"received": 32}
            second.call("sample.upload", finish, ok=False)
            second.call("sample.upload", begin, ok=False)
            sound = first.call("sample.upload", finish)
            assert sound["id"] == found["id"]
            assert set(sound) == {"id", "frames", "channels", "rate", "bytes"}
            assert sound["frames"] == 1 and sound["bytes"] == 4 and sound["id"].startswith("sha256:")
            first.call("sample.upload", finish, ok=False)
            second.call("subscribe", {"target": {"kind": "document", "id": "root"}, "recursive": True})
            # Coalesced messages must both be dispatched, including identical
            # request IDs on independent sessions.
            first.socket.sendall(frame(json.dumps(request("hello", request_id="shared"))) +
                                 frame(json.dumps(request("types", request_id="types"))))
            assert first.response("shared")["ok"]
            assert first.response("types")["ok"]
            assert second.call("hello")
            second.socket.sendall(frame(json.dumps(request("types", request_id="shared"))))
            assert second.response("shared")["ok"]
            # Fragmentation with an interleaved ping and arbitrary TCP splits.
            message = request("hello", request_id="fragmented")
            encoded = json.dumps(message).encode()
            packet = frame(encoded[:20], fin=False) + frame(b"ping", opcode=9) + frame(encoded[20:], opcode=0)
            for chunk in [packet[:1], packet[1:7], packet[7:29], packet[29:]]:
                first.socket.sendall(chunk)
                time.sleep(0.005)
            assert first.receive() == (10, b"ping")
            assert first.response("fragmented")["ok"]

            # Large request + snapshot >128 KiB catches truncated send buffers.
            operations = [{"op": "node.create", "id": f"large-{i}", "type": "constant",
                           "metadata": {"org.sqrctl.test": {"padding": "x" * 50000}}} for i in range(4)]
            operations.append({"op": "node.create", "id": "keys", "type": "midi.input"})
            first.call("transaction", {"operations": operations})
            snapshot = second.call("snapshot")
            assert len(json.dumps(snapshot)) > 200000
            assert any(e.get("event") == "state.changed" and "patch" in e for e in second.events)
            binding = {"nodeId": "keys", "deviceKey": "server-test", "direction": "input"}
            first.call("device.register", binding)
            assert second.call("device.register", binding, ok=False)["code"] == "ownership"
            first.close()
            time.sleep(0.05)
            second.call("device.register", binding)  # Abrupt TCP close releases ownership.
            second.call("device.unregister", {"nodeId": "keys"})

            # Repeated close/reopen catches stale registrations and fd reuse.
            for _ in range(24):
                client = Client(port)
                client.call("hello")
                client.socket.sendall(frame(b"\x03\xe8", opcode=8))
                assert client.receive() == (8, b"\x03\xe8")
                client.close()
            invalid = Client(port)
            clients.append(invalid)
            invalid.socket.sendall(frame("{}", masked=False))
            try:
                invalid.receive()
                raise AssertionError("Unmasked message accepted")
            except (EOFError, ConnectionResetError):
                pass
            # Binding the active address must fail, rather than report success.
            collision = subprocess.run([executable, "--port", str(port), "--webroot", str(www)],
                                       capture_output=True, text=True, timeout=5)
            assert collision.returncode != 0 and "Cannot listen" in collision.stderr
            # Leave a client open through graceful server shutdown.
            assert process.wait(timeout=18) == 0, process.stderr.read()
            print("HTTP files/HEAD/path containment, WebSocket framing/large messages, shared edits, MIDI disconnect, reconnect and graceful shutdown passed")
        finally:
            for client in clients:
                client.close()
            if process.poll() is None:
                process.kill()
                process.wait(timeout=5)


if __name__ == "__main__":
    run(str(Path(sys.argv[1]).resolve()))
