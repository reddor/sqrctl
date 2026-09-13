import socket
import struct
import time

# Connect to the server
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
s.connect(('127.0.0.1', 9876))

# Send WebSocket upgrade request
request = 'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dG9rZW4=\r\nSec-WebSocket-Version: 13\r\n\r\n'
s.send(request.encode())

# Read response
response = s.recv(4096)
print('Response:', response[:200])

if b'101' in response:
    print('WebSocket connected')
    
    # Send text frames
    for i in range(10):
        msg = f'message {i}'.encode()
        mask = bytes([i, i+1, i+2, i+3])
        masked_msg = bytes([b ^ m for b, m in zip(msg, mask * len(msg))])
        frame = struct.pack('!BBB', 0x81, 0x80 | len(msg), 0) + mask + masked_msg
        s.send(frame)
        time.sleep(0.1)
        data = s.recv(4096)
        if data:
            print(f'Got {len(data)} bytes of response')
    
    # Send a larger message (use 16-bit length)
    big_msg = b'A' * 200
    mask = b'\x01\x02\x03\x04'
    masked_msg = bytes([b ^ m for b, m in zip(big_msg, mask * len(big_msg))])
    frame = struct.pack('!BBH', 0x81, 0x80 | 126, len(big_msg)) + mask + masked_msg
    s.send(frame)
    time.sleep(0.5)
    data = s.recv(4096)
    if data:
        print(f'Got {len(data)} bytes for big message')
    
    # Close
    close_frame = struct.pack('!BBB', 0x88, 0x00, 0)
    s.send(close_frame)
    time.sleep(0.5)
    s.close()
    print('Done')
else:
    print('No WebSocket upgrade')
    s.close()
