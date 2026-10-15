"""OSC UDP integration for both native hosts; Python standard library only."""
import json
from pathlib import Path
import re
import socket
import struct
import subprocess
import sys
import tempfile
import time

from webserver import Client, request


def osc_string(value):
    data = value.encode("ascii") + b"\0"
    return data + b"\0" * (-len(data) % 4)


def message(address, tags="", *values):
    data = osc_string(address) + osc_string("," + tags)
    for tag, value in zip(tags, values):
        data += osc_string(value) if tag == "s" else struct.pack("!" + tag, value)
    return data


def bundle(*messages, timetag=1):
    return b"#bundle\0" + struct.pack("!Q", timetag) + b"".join(
        struct.pack("!I", len(item)) + item for item in messages)


def run(executable):
    is_server = "webserver" in Path(executable).stem
    with tempfile.TemporaryDirectory(prefix="sqrctl-osc-") as directory:
        base = [executable] + (["--port", "0"] if is_server else [])
        for options in (["--osc-port", "65536"], ["--osc-port", "-1"], ["--osc-port", "9x"],
                        ["--osc-bind", "127.0.0.1"], ["--osc-port", "0", "--osc-bind", "localhost"]):
            result = subprocess.run(base + options, cwd=directory, capture_output=True, timeout=5)
            assert result.returncode != 0 and b"osc" in result.stderr.lower(), result
        process = subprocess.Popen(base + ["--osc-port", "0"], cwd=directory,
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   text=True, bufsize=1)
        client = None
        sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            if is_server:
                line = process.stdout.readline()
                match = re.search(r"http://127.0.0.1:(\d+)", line)
                assert match, line
                client = Client(int(match[1]))
            line = process.stderr.readline()
            match = re.search(r"OSC listening on udp://127.0.0.1:(\d+)", line)
            assert match, line
            port = int(match[1])

            def call(method, params=None):
                if client:
                    return client.call(method, params)
                msg = request(method, params)
                process.stdin.write(json.dumps(msg) + "\n")
                process.stdin.flush()
                while True:
                    reply = json.loads(process.stdout.readline())
                    if reply.get("requestId") == msg["requestId"]:
                        assert reply["ok"], reply
                        return reply["result"]

            def send(packet):
                sender.sendto(packet, ("127.0.0.1", port))

            def snapshot():
                return call("snapshot")

            def node(document, node_id):
                return next(n for n in document["nodes"] if n["id"] == node_id)

            def wait_value(node_id, port_id, expected):
                deadline = time.monotonic() + 4
                while time.monotonic() < deadline:
                    document = snapshot()
                    if node(document, node_id)["parameters"].get(port_id) == expected:
                        return document
                    time.sleep(0.01)
                raise AssertionError((node_id, port_id, expected, document))

            # A second listener cannot silently steal/share the same UDP port.
            collision = subprocess.run(base + ["--osc-port", str(port)], cwd=directory,
                                       capture_output=True, timeout=5)
            assert collision.returncode != 0 and b"Cannot bind OSC" in collision.stderr, collision
            call("transaction", {"operations": [
                {"op": "node.create", "id": "tone", "type": "oscillator", "parent": "root"}]})
            if client:
                client.call("subscribe", {"target": {"kind": "document", "id": "root"}, "recursive": True})
                client.events.clear()
            send(message("/sqrctl/param/tone/frequency", "ff", 220.0, 221.0))
            wait_value("tone", "frequency", [220.0, 221.0])
            if client:
                assert any(event.get("event") == "state.changed" for event in client.events), \
                    "OSC edits were not forwarded to the editor subscription"
            send(message("/sqrctl/parameter", "ssd", "tone", "frequency", 440.5))
            wait_value("tone", "frequency", [440.5])
            send(bundle(message("/sqrctl/tempo", "i", 128),
                        bundle(message("/sqrctl/param/tone/frequency", "f", 880))))
            document = wait_value("tone", "frequency", [880.0])
            assert node(document, "master")["parameters"]["bpm"] == [128]

            invalid = [b"", b"garbage", message("/sqrctl/tempo", "f", float("nan")),
                       message("/sqrctl/tempo", "f", float("inf")),
                       message("/sqrctl/param/tone/frequency", "f", 999) + b"\0\0\0\0",
                       bundle(message("/sqrctl/param/tone/frequency", "f", 999), message("/unknown")),
                       bundle(message("/sqrctl/param/tone/frequency", "f", 999), timetag=2),
                       bundle(message("/sqrctl/param/tone/frequency", "f", 999),
                              message("/sqrctl/param/missing/value", "f", 1)),
                       bundle(message("/sqrctl/param/tone/frequency", "f", 999),
                              message("/sqrctl/transport/play")),
                       message("/sqrctl/param/tone/frequency", "f", 999) + b"\0" * 20000]
            for index, packet in enumerate(invalid):
                send(packet)
                send(message("/sqrctl/tempo", "i", 150 + index))
                document = wait_value("master", "bpm", [150 + index])
                assert node(document, "tone")["parameters"]["frequency"] == [880.0], index

            for _ in range(200):
                send(b"invalid")
            send(message("/sqrctl/tempo", "i", 175))
            wait_value("master", "bpm", [175])
            assert call("hello")["audio"]["live"] is False
            assert process.poll() is None
        finally:
            sender.close()
            if client:
                client.close()
            if process.poll() is None:
                if not is_server:
                    process.stdin.close()
                    process.wait(timeout=5)
                    assert process.returncode == 0
                else:
                    process.terminate()
            process.wait(timeout=5)
            diagnostics = process.stderr.read()
            if sys.exc_info()[0]:
                print(diagnostics, file=sys.stderr)
            for stream in (process.stdin, process.stdout, process.stderr):
                if not stream.closed:
                    stream.close()
        # The UDP socket is released at shutdown.
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.bind(("127.0.0.1", port))
    print("OSC UDP integration passed:", Path(executable).name)


if __name__ == "__main__":
    run(str(Path(sys.argv[1]).resolve()))
