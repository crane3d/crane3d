import { PlasticityJSON } from "./PlasticityDocument";

export class Chunkifier {
    constructor(
        private readonly magic: string,
        private readonly version: number,
        private readonly json: PlasticityJSON,
        private readonly geometry: Buffer,
    ) {
    }

    serialize(): Buffer {
        const { magic, version, json, geometry } = this;
        const string = Buffer.from(JSON.stringify(json), 'utf-8');
        const header = Buffer.alloc(10 + 4 + 4);
        const length = header.length + 4 + 4 + string.length + 4 + 4 + geometry.length;
        let offset = 0;
        header.write(magic, 'ascii'); offset += 10;
        header.writeUint32LE(version, offset); offset += 4;
        header.writeUint32LE(length, offset); offset += 4;

        const jsonChunk = Buffer.alloc(4 + 4 + string.length);
        JSON: {
            let offset = 0;
            jsonChunk.writeUint32LE(string.length, offset); offset += 4;
            jsonChunk.writeUint32LE(0x4e4f534a /* JSON */, offset); offset += 4;
            string.copy(jsonChunk, offset);
        }
        const geomChunk = Buffer.alloc(4 + 4 + geometry.length);
        geom: {
            let offset = 0;
            geomChunk.writeUint32LE(geometry.length, offset); offset += 4;
            geomChunk.writeUint32LE(0x004e4942 /* BIN */, offset); offset += 4;
            geometry.copy(geomChunk, offset);
        }
        return Buffer.concat([header, jsonChunk, geomChunk]);
    }

    static load(from: Buffer): { json: PlasticityJSON; geometry: Buffer; } {
        let offset = 0;
        const magic = from.toString('utf-8', offset, 10); offset += 10;
        if (magic !== 'plasticity') throw new Error('invalid file header');
        const version = from.readUint32LE(offset); offset += 4;
        if (version !== 1 && version !== 2) throw new Error('invalid version');
        const length = from.readUint32LE(offset); offset += 4;
        if (from.length != length) throw new Error(`invalid buffer length: got ${from.length} but expected ${length}`);
        let json: PlasticityJSON;
        JSON: {
            const chunkLen = from.readUint32LE(offset); offset += 4;
            const chunkMagic = from.readUint32LE(offset); offset += 4;
            if (chunkMagic !== 0x4e4f534a) throw new Error('invalid magic number');
            const string = from.toString('utf-8', offset, offset + chunkLen); offset += chunkLen;
            json = JSON.parse(string) as PlasticityJSON;
        }
        let geometry: Buffer;
        geom: {
            const chunkLen = from.readUint32LE(offset); offset += 4;
            const chunkMagic = from.readUint32LE(offset); offset += 4;
            if (chunkMagic !== 0x004e4942) throw new Error('invalid magic number');
            geometry = Buffer.from(from.subarray(offset, offset + chunkLen)); offset += chunkLen;
        }
        return { json, geometry };
    }
}

export interface BufferJSON {

}

export interface BufferViewJSON {

}

export interface HasBuffers {
    buffers: BufferJSON[];
    bufferViews: BufferJSON[];
}
