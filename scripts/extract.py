"""Offline extraction for one pinned Blender Studio CC0 data bundle. CPython 3.14+ only.
Use raw file offsets from this version's 64-bit little-endian SDNA. Never open a scene.
"""
from compression import zstd
from hashlib import sha256
from pathlib import Path
import gzip
import json
import struct
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ZIP = "811f43accbb31a88266d932f8f5563b2d13586fca0ba2693aad1f5fe582b3515"
BLEND = "3c121505651140ceb4d69fd1d8923f7788ffadd81672f5be14845a5f2c75c137"
NAME = "human-base-meshes-bundle-v1.4.1/human_base_meshes_bundle.blend"


def pinned(data, digest):
    if sha256(data).hexdigest() != digest:
        raise ValueError("Unexpected asset digest")
    return data


def extract(path):
    pinned(path.read_bytes(), ZIP)
    with zipfile.ZipFile(path) as source:
        raw = zstd.decompress(pinned(source.read(NAME), BLEND))
    assert raw.startswith(b"BLENDER-v402")
    pos = 12
    blocks = {}
    while pos < len(raw):
        typ, size, address, _, _ = struct.unpack_from("<4siQii", raw, pos)
        pos += 24
        if typ == b'ENDB':
            break
        data = raw[pos:pos+size]
        blocks[address] = data
        if typ == b'ME\0\0' and data[40:106].split(b'\0')[0] == b'MEGEO-head_animation_realistic':
            mesh = data
        pos += size

    def follow(data, pos):
        return blocks[struct.unpack_from("<Q", data, pos)[0]]

    def layer(pos, label):
        layers = follow(mesh, pos)
        for start in range(0, len(layers), 128):
            if layers[start+32:start+100].split(b'\0')[0] == label:
                return follow(layers, start + 104)
        raise KeyError(label)

    # Source scene object scale 0.9. Store in mm with Z origin at the eye centers.
    vertices = [[round(v*900 - offset, 5) for v, offset in zip(vec, (0, -103.84308, 279.03375))]
                for vec in struct.iter_unpack('<3f', layer(264, b'position'))]
    corners = struct.unpack('<12948i', layer(1008, b'.corner_vert'))
    offsets = struct.unpack('<3235i', follow(mesh, 256))
    faces = [corners[i:j] for i, j in zip(offsets, offsets[1:])]
    assert len(vertices) == 3242 and min(corners) == 0 and max(corners) == 3241
    assert len(faces) == 3234 and all(3 <= len(f) <= 8 for f in faces)
    data = json.dumps([vertices, faces], separators=(',', ':')).encode()
    target = ROOT / 'sources' / 'head.json.gz'
    pinned(data, 'ae77ee183f2dbf78464efe39f448be212f594ec0309830165d2c5d9a6c4346b1')
    with target.open('xb') as output:
        output.write(gzip.compress(data, mtime=0))
    print('CC0 geometry', len(vertices), len(faces), sha256(data).hexdigest())


if __name__ == '__main__':
    extract(Path(sys.argv[1]))
