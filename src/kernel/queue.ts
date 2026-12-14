export interface EnqueueOptions {
    /** When a new task arrives on the same channelId (e.g. 'preview:extrude'), pending tasks on that channel are cancelled. */
    readonly channelId?: string;
}

export class KernelExecutionQueue {
    private tail: Promise<void> = Promise.resolve();
    private pendingByChannel = new Map<string, { cancelled: boolean; reject: (err: unknown) => void }>();

    enqueue<T>(task: () => T, options: EnqueueOptions = {}): Promise<T> {
        const channel = options.channelId;
        if (channel !== undefined) {
            const prev = this.pendingByChannel.get(channel);
            if (prev) {
                prev.cancelled = true;
                prev.reject({
                    code: 'CANCELLED',
                    operation: channel,
                    message: 'Superseded by newer preview update',
                });
                this.pendingByChannel.delete(channel);
            }
        }

        return new Promise<T>((resolve, reject) => {
            const token = { cancelled: false, reject };
            if (channel !== undefined) {
                this.pendingByChannel.set(channel, token);
            }

            this.tail = this.tail.then(() => {
                if (channel !== undefined && this.pendingByChannel.get(channel) === token) {
                    this.pendingByChannel.delete(channel);
                }
                if (token.cancelled) return;
                try {
                    resolve(task());
                } catch (err) {
                    reject(err);
                }
            });
        });
    }
}
