"""Actual UDP output through the native engine, without an audio device."""
import json
import socket
import struct
import subprocess
import sys


def decode(packet):
    def string(offset):
        end = packet.index(b"\0", offset)
        return packet[offset:end].decode("ascii"), (end + 4) & ~3
    address, offset = string(0)
    tags, offset = string(offset)
    values = []
    for tag in tags[1:]:
        if tag in "fi":
            values.append(struct.unpack_from("!" + tag, packet, offset)[0])
            offset += 4
        else:
            assert tag in "TF", tags
            values.append(tag == "T")
    assert offset == len(packet)
    return address, tags, values


def run(executable):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as receiver:
        receiver.bind(("127.0.0.1", 0))
        receiver.settimeout(2)
        process = subprocess.Popen([executable, "--output-fixture", str(receiver.getsockname()[1])],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        def call(**command):
            process.stdin.write(json.dumps(command) + "\n")
            process.stdin.flush()
            line = process.stdout.readline()
            assert line, process.stderr.read()
            return json.loads(line)
        def receive():
            return decode(receiver.recv(4096))
        def silent():
            receiver.settimeout(.1)
            try:
                packet = receiver.recv(4096)
                raise AssertionError(("Unexpected output", decode(packet)))
            except socket.timeout:
                pass
            finally:
                receiver.settimeout(2)
        try:
            # Multiple elapsed samples collapse to one latest-value packet.
            state = call(render=1601)
            assert receive() == ("/fixture", ",ff", [1.25, -2.5])
            assert state["nodes"][0]["sent"] == 1
            silent()
            call(data={"enabled": False})
            call(render=1601)
            silent()
            call(data={"enabled": True, "mode": "trigger", "format": "int"}, value=[1.25, -2.5])
            call(render=32)
            silent()
            call(trigger=1)
            call(render=32)
            assert receive() == ("/fixture", ",ii", [1, -3])
            call(render=64)
            silent()  # Held-high trigger is not repeated.
            call(trigger=0)
            call(render=32)
            call(data={"format": "bool"}, value=[0, 2])
            call(render=32)
            call(trigger=1)
            call(render=32)
            packet = receive()
            assert packet == ("/fixture", ",FT", [False, True]), packet
            # Reconfigure before servicing a captured packet: old destination/address
            # must not receive queued values from the previous node configuration.
            call(trigger=0)
            call(render=32)
            call(trigger=1)
            call(render=32, data={"address": "/changed"})
            silent()
            call(render=32)
            assert receive()[0] == "/changed"
            # Signal math may exceed int32 even though authored controls are bounded.
            call(data={"mode": "continuous", "format": "int"}, operations=[
                {"op": "node.create", "id": "large", "type": "multiply",
                 "parameters": {"a": [1e9], "b": [3]}},
                {"op": "connect", "id": "large-value", "from": "large", "output": "out",
                 "to": "send", "input": "value"},
            ])
            state = call(render=1601)
            assert state["nodes"][0]["failed"] > 0 and "int32" in state["nodes"][0]["error"]
            silent()
            call(operations=[{"op": "node.delete", "id": "large"}], value=[.5])
            call(render=1601, delete=True)
            silent()
            assert call(render=32)["nodes"] == []
        finally:
            process.stdin.close()
            process.wait(timeout=5)
            assert process.returncode == 0, process.stderr.read()
            process.stdout.close()
            process.stderr.close()
    print("Native OSC output UDP delivery passed")


if __name__ == "__main__":
    run(sys.argv[1])
