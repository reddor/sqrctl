import socket
import struct
import time

s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.connect(('127.0.0.1', 9876))

request = 'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dG9rZW4=\r\nSec-WebSocket-Version: 13\r\n\r\n'
s.send(request.encode())
response = s.recv(4096)
if b'101' in response:
    print('WebSocket connected')
    for size in [1, 10, 100, 500, 1000, 5000, 10000]:
        msg = b'A' * size
        mask = b'\x01\x02\x03\x04'
        masked_msg = bytes([b ^ m for b, m in zip(msg, mask * len(msg))])
        if size < 126:
            frame = struct.pack('!BBB', 0x81, 0x80 | size, 0) + mask + masked_msg
        elif size < 65536:
            frame = struct.pack('!BBH', 0x81, 0x80 | 126, size) + mask + masked_msg
        else:
            frame = struct.pack('!BBQ', 0x81, 0x80 | 127, size) + mask + masked_msg
        s.send(frame)
        time.sleep(0.1)
        data = s.recv(4096)
        if data:
            print(f'Sent {size} bytes, got {len(data)} bytes')
    # Close
    s.send(struct.pack('!BBB', 0x88, 0x00, 0))
    time.sleep(0.5)
    s.close()
    # Open a second connection and close it quickly to trigger delayedFree
    s2 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s2.connect(('127.0.0.1', 9876))
    s2.send(request.encode())
    s2.recv(4096)
    s2.close()
    time.sleep(1)
    print('Done')
else:
    print('No upgrade')
    s.close()
