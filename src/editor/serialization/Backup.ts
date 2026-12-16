import * as fs from 'fs';
import * as path from 'path';
import { EditorSignals } from "../EditorSignals";
import { EditorOriginator } from "../History";
import { Crane3DDocument } from './Crane3DDocument';
import { TempDir } from './TempDir';

export class Backup {
    constructor(
        private readonly originator: EditorOriginator,
        private readonly signals: EditorSignals
    ) {
        signals.commandFinishedSuccessfully.add(() => this.save());
        signals.historyChanged.add(() => this.save());
    }

    async save() {
        await TempDir.create();
        const document = new Crane3DDocument(this.originator);
        const tempFilePath = this.tempFilePath;
        await document.save(tempFilePath);
    }

    async load(): Promise<'loaded' | 'skipped' | 'quarantined' | 'empty'> {
        if (process.env.CRANE3D_SKIP_BACKUP === '1') {
            console.warn('[Backup] Skipping automatic backup restore (CRANE3D_SKIP_BACKUP=1).');
            return 'skipped';
        }

        const tempFilePath = this.tempFilePath;
        const lockFilePath = this.loadLockFilePath;

        // If the lock file still exists from a previous run, the renderer crashed
        // (e.g. native access violation) while loading the backup. Quarantine the
        // corrupt backup so the app can start cleanly instead of crash-looping.
        if (fs.existsSync(lockFilePath)) {
            this.quarantineCorruptBackup(tempFilePath);
            fs.rmSync(lockFilePath, { force: true });
            console.warn('[Backup] Previous startup crashed while restoring backup; quarantined corrupt backup and started with a clean document.');
            return 'quarantined';
        }

        if (!fs.existsSync(tempFilePath)) {
            return 'empty';
        }

        fs.mkdirSync(path.dirname(lockFilePath), { recursive: true });
        fs.writeFileSync(lockFilePath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
        try {
            await Crane3DDocument.open(tempFilePath, this.originator);
            this.originator.debug();
            this.originator.validate();
            this.signals.backupLoaded.dispatch();
            return 'loaded';
        } finally {
            fs.rmSync(lockFilePath, { force: true });
        }
    }

    private quarantineCorruptBackup(tempFilePath: string) {
        const suffix = `.corrupt.${Date.now()}`;
        for (const candidate of [tempFilePath, `${tempFilePath}.smb`]) {
            if (fs.existsSync(candidate)) {
                try {
                    fs.renameSync(candidate, `${candidate}${suffix}`);
                } catch (e) {
                    console.warn(`[Backup] Failed to quarantine ${candidate}:`, e);
                    try {
                        fs.rmSync(candidate, { force: true });
                    } catch {
                        // ignore cleanup error
                    }
                }
            }
        }
    }

    async clear() {
        try {
            await TempDir.clear();
            await TempDir.create();
        } catch (e) {
            console.warn(e);
        }
    }

    get tempFilePath() {
        return path.join(TempDir.dir, `backup.${process.env.NODE_ENV ?? 'env'}.crane`);
    }

    get loadLockFilePath() {
        return path.join(TempDir.dir, `backup.${process.env.NODE_ENV ?? 'env'}.loading.lock`);
    }
}