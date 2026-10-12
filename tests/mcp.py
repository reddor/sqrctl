"""MCP Streamable HTTP integration against the actual server (stdlib only)."""
import contextlib
import http.client
import json
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

from webserver import Client


HEADERS = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream",
           "MCP-Protocol-Version": "2025-11-25"}


def rpc(method, params=None, request_id=1):
    return {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}


@contextlib.contextmanager
def server(executable, root, enabled=True, webroot=True):
    process = subprocess.Popen([executable, "--port", "0"] + (["--webroot", str(root)] if webroot else []) + [
                                "--run-seconds", "45"] + (["--mcp"] if enabled else []),
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=root)
    try:
        line = process.stdout.readline()
        match = re.search(r"http://127.0.0.1:(\d+)", line)
        assert match, (line, process.stderr.read() if process.poll() is not None else "")
        yield int(match[1])
        assert process.poll() is None, process.stderr.read()
    finally:
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=5)
        process.stdout.close()
        process.stderr.close()


class MCP:
    def __init__(self, port):
        self.connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)

    def send(self, message=None, *, method="POST", headers=None, status=200, raw=None):
        body = raw if raw is not None else json.dumps(message) if message is not None else None
        self.connection.request(method, "/mcp", body=body, headers=HEADERS | (headers or {}))
        response = self.connection.getresponse()
        content = response.read()
        assert response.status == status, (response.status, status, content)
        if status == 202:
            assert content == b"" and response.getheader("Content-Length") == "0"
        if status == 200:
            assert response.getheader("Content-Type") == "application/json"
            assert response.getheader("Mcp-Session-Id") is None
            return json.loads(content)
        if response.getheader("Content-Type") == "application/json":
            return json.loads(content)
        return content

    def call(self, name, arguments=None, failed=False):
        response = self.send(rpc("tools/call", {"name": name, "arguments": arguments or {}}))
        assert "error" not in response, response
        result = response["result"]
        assert result["isError"] is failed, result
        assert json.loads(result["content"][0]["text"]) == result["structuredContent"]
        return result["structuredContent"]["result"]

    def close(self):
        self.connection.close()


def raw_request(port, packet, status):
    with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
        connection.sendall(packet)
        response = http.client.HTTPResponse(connection)
        response.begin()
        content = response.read()
        assert response.status == status, (response.status, content)


def run(executable):
    with tempfile.TemporaryDirectory(prefix="sqrctl-mcp-") as root:
        root = Path(root)
        (root / "index.html").write_text("MCP integration test")
        with server(executable, root, enabled=False) as port:
            mcp = MCP(port)
            mcp.send(method="GET", status=404)
            mcp.send(raw="", status=404)
            mcp.close()
        with server(executable, root) as port:
            mcp = MCP(port)
            initialization = {"protocolVersion": "2025-11-25", "capabilities": {},
                              "clientInfo": {"name": "sqrctl-integration", "version": "1"}}
            for version in ("2025-11-25", "2025-06-18", "2025-03-26", "2099-01-01"):
                result = mcp.send(rpc("initialize", initialization | {"protocolVersion": version}, "init"))
                assert result["id"] == "init"
                assert result["result"]["protocolVersion"] == (version if version in ("2025-11-25", "2025-06-18") else "2025-11-25")
                assert result["result"]["capabilities"] == {"tools": {"listChanged": False}}
            assert mcp.send(rpc("initialize"))["error"]["code"] == -32602
            mcp.send({"jsonrpc": "2.0", "method": "notifications/initialized"}, status=202)
            mcp.send({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": 1}}, status=202)
            mcp.send({"jsonrpc": "2.0", "id": 99, "result": {}}, status=202)
            mcp.send({"jsonrpc": "2.0", "id": 99, "error": {"code": -32603, "message": "test"}}, status=202)
            assert mcp.send(rpc("ping", request_id=0))["result"] == {}
            assert mcp.send(rpc("unknown"))["error"]["code"] == -32601
            assert mcp.send(rpc("tools/call", {"name": "shell"}))["error"]["code"] == -32602
            assert mcp.send(rpc("tools/list", {"cursor": "bad"}))["error"]["code"] == -32602
            assert mcp.send(raw="{", status=400)["error"]["code"] == -32700
            assert mcp.send(raw="[" * 1000 + "0" + "]" * 1000, status=400)["error"]["code"] == -32600
            for bad in ([], [rpc("ping")], {}, {"jsonrpc": "1.0", "id": 1, "method": "ping"},
                        rpc("ping", request_id=None), rpc("ping", request_id=True),
                        rpc("ping", request_id=1.25), rpc("ping") | {"params": []},
                        {"jsonrpc": "2.0", "id": 99, "error": "invalid"}):
                assert mcp.send(bad, status=400)["error"]["code"] == -32600
            for method in ("GET", "DELETE", "OPTIONS", "HEAD"):
                mcp.send(method=method, status=405)
            mcp.send(rpc("ping"), headers={"MCP-Protocol-Version": "invalid"}, status=400)
            mcp.send(rpc("ping"), headers={"MCP-Protocol-Version": ""}, status=400)
            mcp.send(rpc("ping"), headers={"MCP-Protocol-Version": "2025-03-26"}, status=400)
            mcp.send(rpc("ping"), headers={"Content-Type": "text/plain"}, status=415)
            for origin in ("null", "", "https://evil.example", f"http://localhost:{port + 1}",
                           f"http://localhost:{port}.evil.example", f"http://localhost:{port}/"):
                mcp.send(rpc("ping"), headers={"Origin": origin}, status=403)
            for host in ("evil.example", f"localhost:{port}.evil.example", f"127.0.0.1:{port + 1}"):
                mcp.send(rpc("ping"), headers={"Host": host}, status=403)
            mcp.send(rpc("ping"), headers={"Host": "evil.example", "Origin": "http://evil.example"}, status=403)
            for host in (f"localhost:{port}", f"127.0.0.1:{port}"):
                mcp.send(rpc("ping"), headers={"Host": host, "Origin": f"http://{host}"})
            catalog = mcp.send(rpc("tools/list"))["result"]["tools"]
            names = {tool["name"] for tool in catalog}
            assert len(names) == len(catalog) == 11
            for tool in catalog:
                assert tool["inputSchema"]["type"] == "object"
                assert tool["annotations"]["openWorldHint"] is False
            assert mcp.call("sqrctl_hello")["audio"]["live"] is False
            assert any(t["type"] == "oscillator" for t in mcp.call("sqrctl_types"))
            assert mcp.call("sqrctl_status")["playing"] is None
            mcp.call("sqrctl_plan")
            assert mcp.call("sqrctl_transport", {"action": "play"}, failed=True)["error"]["code"] == "unavailable"
            for args in ({"action": "seek"}, {"action": "seek", "beat": -1}, {"action": "other"}):
                assert mcp.call("sqrctl_transport", args, failed=True)["error"]["code"] == "invalid_arguments"

            editor = Client(port)
            try:
                editor.call("subscribe", {"target": {"kind": "document", "id": "root"}, "recursive": True})
                snapshot = mcp.call("sqrctl_snapshot")
                operations = [{"op": "node.create", "id": "mcp-osc", "type": "oscillator"},
                              {"op": "parameter.set", "nodeId": "mcp-osc", "portId": "frequency", "values": [220]},
                              {"op": "connect", "id": "mcp-wire", "from": "mcp-osc", "output": "out", "to": "master", "input": "audio"}]
                changed = mcp.call("sqrctl_transaction", {"operations": operations, "expectedRevision": snapshot["revision"]})
                assert changed["revision"] != snapshot["revision"]
                assert editor.call("snapshot") == mcp.call("sqrctl_snapshot")
                assert any(event.get("event") == "state.changed" for event in editor.events)
                rename = [{"op": "node.rename", "id": "mcp-osc", "name": "Editor changed it"}]
                editor.call("transaction", {"operations": rename})
                conflict = mcp.call("sqrctl_transaction", {"operations": rename, "expectedRevision": changed["revision"]}, failed=True)
                assert conflict["error"]["code"] == "conflict"
                before = mcp.call("sqrctl_snapshot")
                invalid = [{"op": "node.create", "id": "should-rollback", "type": "constant"},
                           {"op": "connect", "from": "should-rollback", "output": "out", "to": "missing", "input": "audio"}]
                mcp.call("sqrctl_transaction", {"operations": invalid}, failed=True)
                for args in ({}, {"operations": []}, {"operations": rename, "expectedRevision": "1junk"},
                             {"operations": rename, "typo": True}, {"operations": [{"op": "node.delete"}]}):
                    assert mcp.call("sqrctl_transaction", args, failed=True)["error"]["code"] == "invalid_arguments"
                # A notification must never invoke a mutating tool.
                mcp.send({"jsonrpc": "2.0", "method": "tools/call", "params": {
                    "name": "sqrctl_transaction", "arguments": {"operations": rename}}}, status=202)
                assert mcp.call("sqrctl_snapshot") == before
                assert mcp.call("sqrctl_document_load", {"document": snapshot, "expectedRevision": snapshot["revision"]}, failed=True)["error"]["code"] == "conflict"
                mcp.call("sqrctl_document_load", {"document": snapshot, "expectedRevision": before["revision"]})
                assert all(node["id"] != "mcp-osc" for node in editor.call("snapshot")["nodes"])

                # All preset tools operate on inline data, without a filesystem library.
                mcp.call("sqrctl_transaction", {"operations": [
                    {"op": "node.create", "id": "mcp-group", "type": "group", "name": "Test group"},
                    {"op": "node.create", "id": "mcp-constant", "type": "constant", "parent": "mcp-group"}]})
                preset = mcp.call("sqrctl_preset_capture", {"nodeId": "mcp-group", "presetId": "org.sqrctl.mcp-test"})["preset"]
                mcp.call("sqrctl_preset_validate", {"preset": preset})
                revision = mcp.call("sqrctl_snapshot")["revision"]
                inserted = mcp.call("sqrctl_preset_instantiate", {"preset": preset, "expectedRevision": revision})
                assert inserted["rootId"] != "mcp-group"
                assert mcp.call("sqrctl_preset_instantiate", {"preset": preset, "expectedRevision": revision}, failed=True)["error"]["code"] == "conflict"

                # A body and response larger than the socket buffer, fragmented
                # across TCP reads, followed by a pipelined request.
                padding = "x" * 50000 + "\r\n\r\nGET / HTTP/1.1\r\n"
                message = rpc("tools/call", {"name": "sqrctl_transaction", "arguments": {"operations": [
                    {"op": "node.create", "id": f"large-{i}", "type": "constant",
                     "metadata": {"org.sqrctl.mcp": padding}} for i in range(4)]}})
                body = json.dumps(message).encode()
                packet = (f"POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n"
                          f"Content-Length: {len(body)}\r\n\r\n").encode() + body
                follow = json.dumps(rpc("ping", request_id="pipeline")).encode()
                packet += (f"POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n"
                           f"Content-Length: {len(follow)}\r\nConnection: close\r\n\r\n").encode() + follow
                with socket.create_connection(("127.0.0.1", port), timeout=5) as connection:
                    for chunk in (packet[:7], packet[7:150], packet[150:4096], packet[4096:]):
                        connection.sendall(chunk)
                        time.sleep(0.005)
                    received = b""
                    while chunk := connection.recv(65536):
                        received += chunk
                    assert received.count(b"HTTP/1.1 200 OK") == 2, received[:1000]
                    assert b'"isError":false' in received and b'"id":"pipeline"' in received, received
                assert next(node for node in mcp.call("sqrctl_snapshot")["nodes"] if node["id"] == "large-0")["metadata"]["org.sqrctl.mcp"] == padding
                # Fresh HTTP connections may reuse RPC IDs without replaying a
                # different client's prior result; request sessions are ephemeral.
                for _ in range(20):
                    other = MCP(port)
                    assert other.call("sqrctl_snapshot") == editor.call("snapshot")
                    other.close()
            finally:
                editor.close()

            base = f"POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n"
            for extra, expected in (("Content-Length: 1048577\r\n", 413),
                                    ("Content-Length: -1\r\n", 400),
                                    ("Content-Length: 1junk\r\n", 400),
                                    ("Content-Length: \r\n", 400),
                                    ("Content-Length: 0\r\nContent-Length: 1\r\n", 400),
                                    ("Transfer-Encoding: chunked\r\n", 400),
                                    ("Content-Length: 0\r\nTransfer-Encoding: chunked\r\n", 400),
                                    ("Content-Length: 0\r\nExpect: 100-continue\r\n", 417),
                                    ("Content-Length: 0\r\nOrigin: null\r\nOrigin: http://localhost\r\n", 400)):
                raw_request(port, (base + extra + "\r\n").encode(), expected)
            raw_request(port, (base + "Connection: close\r\n\r\n").encode(), 400)
            raw_request(port, (base.replace("/mcp", "/") + "Content-Length: 2\r\n\r\n{}").encode(), 400)
            assert mcp.send(rpc("ping"))["result"] == {}
            mcp.close()
        # A standalone packaged binary starts with MCP even without web assets.
        standalone = root / Path(executable).name
        shutil.copy2(executable, standalone)
        with server(str(standalone), root, webroot=False) as port:
            mcp = MCP(port)
            assert mcp.call("sqrctl_hello")["role"] == "master"
            mcp.connection.request("GET", "/")
            response = mcp.connection.getresponse()
            assert response.status == 404
            response.read()
            mcp.close()
    print("MCP lifecycle, tool discovery/calls, shared edits, revision conflicts, presets, framing, bounds and origin checks passed")


if __name__ == "__main__":
    run(str(Path(sys.argv[1]).resolve()))
