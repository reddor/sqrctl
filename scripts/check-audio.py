import struct
f = open('out/dnb-bass.wav', 'rb')
header = f.read(44)
# RIFF: 0-3, size: 4-7, WAVE: 8-11
# fmt chunk: "fmt " at 12-15, size at 16-19, data at 20-35
# data chunk: "data" at 36-39, size at 40-43
wFormatTag = struct.unpack('<H', header[20:22])[0]
nChannels = struct.unpack('<H', header[22:24])[0]
nSampleRate = struct.unpack('<I', header[24:28])[0]
byteRate = struct.unpack('<I', header[28:32])[0]
blockAlign = struct.unpack('<H', header[32:34])[0]
nBitsPerSample = struct.unpack('<H', header[34:36])[0]
data_size = struct.unpack('<I', header[40:44])[0]
print(f'Format: {wFormatTag}, Channels: {nChannels}, Rate: {nSampleRate}, Block: {blockAlign}, Bits: {nBitsPerSample}')
print(f'Data: {data_size} bytes')
data = f.read(data_size)
f.close()
n_samples = len(data) // 4
samples = struct.unpack(f'<{n_samples}f', data)
total = n_samples // nChannels
print(f'Frames: {total} ({total/nSampleRate:.1f}s)')
peak_l = max(abs(samples[i*2]) for i in range(total))
peak_r = max(abs(samples[i*2+1]) for i in range(total))
rms_l = (sum(samples[i*2]**2 for i in range(total)) / total) ** 0.5
rms_r = (sum(samples[i*2+1]**2 for i in range(total)) / total) ** 0.5
print(f'Peak L: {peak_l:.4f}  R: {peak_r:.4f}')
print(f'RMS  L: {rms_l:.4f}  R: {rms_r:.4f}')
for s in range(min(8, total // nSampleRate)):
    start = s * nSampleRate
    end = start + nSampleRate
    chunk = samples[start*2:end*2]
    pk = max(abs(x) for x in chunk)
    print(f'  s{s}: peak={pk:.4f}')
clip = sum(1 for x in samples if abs(x) > 0.99)
print(f'Clipping: {clip}/{len(samples)} ({clip/len(samples)*100:.2f}%)')
zero = sum(1 for x in samples if x == 0)
print(f'Silent: {zero}/{len(samples)} ({zero/len(samples)*100:.1f}%)')
