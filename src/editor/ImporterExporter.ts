import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as THREE from 'three';
import { getKernel, HandleRef, type KernelMeshData, type RawHandle } from '../kernel/index';
import type * as gk from '../kernel/kernel';
import ContourManager from './curves/ContourManager';
import { EditorSignals } from './EditorSignals';
import { Empties } from './Empties';
import { GeometryDatabase } from './GeometryDatabase';
import { EditorOriginator } from './History';
import { Images } from './Images';
import { PlaneDatabase } from './PlaneDatabase';
import { Scene } from './Scene';
import { Chunkifier } from './serialization/Chunkifier';
import { Crane3DDocument } from './serialization/Crane3DDocument';
import { ConstructionPlane } from './snaps/ConstructionPlaneSnap';

export const supportedExtensions = ['smb', 'obj', 'stl', 'stp', 'step', 'igs', 'iges', 'png', 'jpg', 'jpeg'];

export interface CadConverterResult {
    readonly ok: boolean;
    readonly entities?: number;
    readonly error?: string;
}

/**
 * Generates Wavefront OBJ text directly from one or more KernelMeshData buffers.
 */
export function exportMeshToObj(meshes: readonly KernelMeshData[], objectName = 'Crane3DModel'): string {
    const lines: string[] = [
        '# Exported by Crane3D (SMLib)',
        `o ${objectName}`,
    ];
    let vertexOffset = 1;
    let normalOffset = 1;

    for (let mIdx = 0; mIdx < meshes.length; mIdx++) {
        const mesh = meshes[mIdx];
        for (const face of mesh.faces) {
            lines.push(`g solid_${mIdx}_face_${face.faceId}`);
            const pos = face.positions;
            const norm = face.normals;
            const vertCount = Math.floor(pos.length / 3);
            for (let i = 0; i < vertCount; i++) {
                lines.push(`v ${pos[i * 3]} ${pos[i * 3 + 1]} ${pos[i * 3 + 2]}`);
            }
            const hasNormals = norm.length === pos.length;
            if (hasNormals) {
                for (let i = 0; i < vertCount; i++) {
                    lines.push(`vn ${norm[i * 3]} ${norm[i * 3 + 1]} ${norm[i * 3 + 2]}`);
                }
            }
            const idx = face.indices;
            for (let i = 0; i + 2 < idx.length; i += 3) {
                const a = idx[i] + vertexOffset;
                const b = idx[i + 1] + vertexOffset;
                const c = idx[i + 2] + vertexOffset;
                if (hasNormals) {
                    const na = idx[i] + normalOffset;
                    const nb = idx[i + 1] + normalOffset;
                    const nc = idx[i + 2] + normalOffset;
                    lines.push(`f ${a}//${na} ${b}//${nb} ${c}//${nc}`);
                } else {
                    lines.push(`f ${a} ${b} ${c}`);
                }
            }
            vertexOffset += vertCount;
            if (hasNormals) normalOffset += vertCount;
        }
    }
    return lines.join('\n') + '\n';
}

/**
 * Generates binary STL buffer directly from one or more KernelMeshData buffers.
 */
export function exportMeshToStlBinary(meshes: readonly KernelMeshData[], headerText = 'Crane3D Binary STL'): Buffer {
    let totalTriangles = 0;
    for (const mesh of meshes) {
        for (const face of mesh.faces) {
            totalTriangles += Math.floor(face.indices.length / 3);
        }
    }

    const buffer = Buffer.alloc(84 + totalTriangles * 50);
    buffer.write(headerText.slice(0, 80), 0, 'ascii');
    buffer.writeUInt32LE(totalTriangles, 80);

    let offset = 84;
    for (const mesh of meshes) {
        for (const face of mesh.faces) {
            const pos = face.positions;
            const idx = face.indices;
            for (let i = 0; i + 2 < idx.length; i += 3) {
                const i0 = idx[i] * 3;
                const i1 = idx[i + 1] * 3;
                const i2 = idx[i + 2] * 3;

                const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
                const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
                const cx = pos[i2], cy = pos[i2 + 1], cz = pos[i2 + 2];

                const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
                const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
                let nx = e1y * e2z - e1z * e2y;
                let ny = e1z * e2x - e1x * e2z;
                let nz = e1x * e2y - e1y * e2x;
                const len = Math.hypot(nx, ny, nz);
                if (len > 1e-12) {
                    nx /= len; ny /= len; nz /= len;
                } else {
                    nx = 0; ny = 0; nz = 1;
                }

                buffer.writeFloatLE(nx, offset); offset += 4;
                buffer.writeFloatLE(ny, offset); offset += 4;
                buffer.writeFloatLE(nz, offset); offset += 4;

                buffer.writeFloatLE(ax, offset); offset += 4;
                buffer.writeFloatLE(ay, offset); offset += 4;
                buffer.writeFloatLE(az, offset); offset += 4;

                buffer.writeFloatLE(bx, offset); offset += 4;
                buffer.writeFloatLE(by, offset); offset += 4;
                buffer.writeFloatLE(bz, offset); offset += 4;

                buffer.writeFloatLE(cx, offset); offset += 4;
                buffer.writeFloatLE(cy, offset); offset += 4;
                buffer.writeFloatLE(cz, offset); offset += 4;

                buffer.writeUInt16LE(0, offset); offset += 2;
            }
        }
    }
    return buffer;
}

/**
 * Parses a Wavefront OBJ string into vertex and triangle index counts for verification/import.
 */
export function parseObjStats(objText: string): { vertexCount: number; triangleCount: number } {
    let vertexCount = 0;
    let triangleCount = 0;
    for (const rawLine of objText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line.startsWith('v ')) vertexCount++;
        else if (line.startsWith('f ')) {
            const parts = line.split(/\s+/).slice(1);
            if (parts.length >= 3) triangleCount += parts.length - 2;
        }
    }
    return { vertexCount, triangleCount };
}

/**
 * Parses a binary STL buffer header & triangle count for verification/import.
 */
export function parseStlBinaryStats(buf: Buffer): { triangleCount: number; byteLengthValid: boolean } {
    if (buf.length < 84) return { triangleCount: 0, byteLengthValid: false };
    const triangleCount = buf.readUInt32LE(80);
    return {
        triangleCount,
        byteLengthValid: buf.length === 84 + triangleCount * 50,
    };
}

/**
 * Invokes the out-of-process `crane-cad-converter` CLI for STEP/IGES <-> SMB exchange.
 */
export function invokeCadConverter(
    inputPath: string,
    outputPath: string,
    format: 'smb' | 'step' | 'iges',
    converterBinPath?: string,
): Promise<CadConverterResult> {
    const cliPath = converterBinPath ?? path.resolve(__dirname, '../../tools/cad-converter/bin/crane-cad-converter.js');
    const isNodeScript = cliPath.endsWith('.js');
    const cmd = isNodeScript ? process.execPath : cliPath;
    const args = isNodeScript
        ? [cliPath, '--in', inputPath, '--out', outputPath, '--format', format]
        : ['--in', inputPath, '--out', outputPath, '--format', format];

    return new Promise((resolve) => {
        execFile(cmd, args, { timeout: 60_000 }, (error, stdout, stderr) => {
            const outText = (stdout || '').trim();
            if (outText.length > 0) {
                try {
                    const parsed = JSON.parse(outText) as CadConverterResult;
                    resolve(parsed);
                    return;
                } catch {
                    // fall through
                }
            }
            if (error) {
                resolve({ ok: false, error: stderr?.trim() || error.message });
            } else {
                resolve({ ok: true, entities: 1 });
            }
        });
    });
}

export class ImporterExporter {
    constructor(
        private readonly originator: EditorOriginator,
        private readonly db: GeometryDatabase,
        private readonly empties: Empties,
        private readonly scene: Scene,
        private readonly images: Images,
        private readonly contours: ContourManager,
        private readonly signals: EditorSignals,
    ) { }

    async open(filePath: string) {
        const data = await fs.promises.readFile(filePath);
        const { json, geometry: payload } = Chunkifier.load(data);
        this.originator.clear();
        await Crane3DDocument.load(json, payload, this.originator);
        try {
            this.originator.debug();
            this.originator.validate();
        } catch (err) {
            console.warn('Non-fatal validation warning while opening document:', err);
        }
        this.signals.backupLoaded.dispatch();
    }

    async import(filePaths: string[], cplane?: ConstructionPlane) {
        const { db, empties, images, scene } = this;
        const kernel = getKernel();

        for (const filePath of filePaths) {
            if (/\.smb$/i.test(filePath)) {
                const data = new Uint8Array(await fs.promises.readFile(filePath));
                const res = kernel.io.deserializeFromSmb(data);
                if (!res.ok) {
                    console.error(`Failed to import ${filePath}: ${res.error.message}`);
                    continue;
                }
                const ref = new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                await db.addItem(ref as unknown as gk.Item);
            } else if (/\.(stp|step|igs|iges)$/i.test(filePath)) {
                const tmpSmb = path.join(os.tmpdir(), `crane_import_${Date.now()}_${Math.random().toString(16).slice(2)}.smb`);
                try {
                    const conv = await invokeCadConverter(filePath, tmpSmb, 'smb');
                    if (!conv.ok) {
                        console.error(`CAD converter failed for ${filePath}: ${conv.error}`);
                        continue;
                    }
                    const data = new Uint8Array(await fs.promises.readFile(tmpSmb));
                    const res = kernel.io.deserializeFromSmb(data);
                    if (res.ok) {
                        const ref = new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                        await db.addItem(ref as unknown as gk.Item);
                    }
                } finally {
                    await fs.promises.unlink(tmpSmb).catch(() => {});
                }
            } else if (/\.(png|jpg|jpeg)$/i.test(filePath)) {
                if (cplane === undefined) cplane = PlaneDatabase.XY;
                const data = await fs.promises.readFile(filePath);
                await images.add(filePath, data);
                const empty = empties.addImage(filePath);
                const transform = { position: cplane.p.clone(), quaternion: cplane.orientation.clone(), scale: new THREE.Vector3(1, 1, 1) };
                scene.setTransform(empty, transform);
            } else {
                console.warn(`Unsupported import extension for ${filePath}`);
            }
        }
    }

    async export(filePath: string) {
        const kernel = getKernel();

        if (/\.crane$/i.test(filePath)) {
            const document = new Crane3DDocument(this.originator);
            const { json, geometry: payload } = await document.serialize(filePath);
            const chunkifier = new Chunkifier('crane3d', 2, json, payload);
            const buffer = chunkifier.serialize();
            return fs.promises.writeFile(filePath, buffer);
        }

        const handles = this.collectActiveSolidHandles();

        if (/\.smb$/i.test(filePath)) {
            if (handles.length === 0) {
                throw new Error('No SMLib solids available to export as .smb');
            }
            const res = kernel.io.serializeToSmb(handles[0]);
            if (!res.ok) throw new Error(res.error.message);
            return fs.promises.writeFile(filePath, res.value);
        }

        if (/\.obj$/i.test(filePath)) {
            const meshes = this.tessellateHandles(handles);
            const objText = exportMeshToObj(meshes, path.basename(filePath, path.extname(filePath)));
            return fs.promises.writeFile(filePath, objText, 'utf-8');
        }

        if (/\.stl$/i.test(filePath)) {
            const meshes = this.tessellateHandles(handles);
            const stlBuf = exportMeshToStlBinary(meshes);
            return fs.promises.writeFile(filePath, stlBuf);
        }

        if (/\.(stp|step|igs|iges)$/i.test(filePath)) {
            if (handles.length === 0) {
                throw new Error('No SMLib solids available to export');
            }
            const format: 'step' | 'iges' = /\.(igs|iges)$/i.test(filePath) ? 'iges' : 'step';
            const tmpSmb = path.join(os.tmpdir(), `crane_export_${Date.now()}_${Math.random().toString(16).slice(2)}.smb`);
            try {
                const ser = kernel.io.serializeToSmb(handles[0]);
                if (!ser.ok) throw new Error(ser.error.message);
                await fs.promises.writeFile(tmpSmb, ser.value);
                const conv = await invokeCadConverter(tmpSmb, filePath, format);
                if (!conv.ok) {
                    throw new Error(conv.error || `Failed to export ${format.toUpperCase()}`);
                }
            } finally {
                await fs.promises.unlink(tmpSmb).catch(() => {});
            }
            return;
        }

        throw new Error(`Unsupported export format: ${filePath}`);
    }

    private collectActiveSolidHandles(): RawHandle[] {
        const memento = this.db.saveToMemento();
        try {
            const handles: RawHandle[] = [];
            for (const entry of memento.geometryModel.values()) {
                const model = entry.model as unknown;
                if (model instanceof HandleRef && model.raw.kind !== 'curve') {
                    handles.push(model.raw);
                }
            }
            return handles;
        } finally {
            memento.dispose();
        }
    }

    private tessellateHandles(handles: readonly RawHandle[]): KernelMeshData[] {
        const kernel = getKernel();
        const meshes: KernelMeshData[] = [];
        for (const h of handles) {
            const tess = kernel.tessellation.tessellate(h, { quality: 'standard' });
            if (tess.ok) meshes.push(tess.value);
        }
        return meshes;
    }
}