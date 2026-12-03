// Minimal renderer-side event bus used by the module registry and core UI.
class EventBus {
    constructor() {
        this._listeners = new Map();
    }

    on(event, callback) {
        if (typeof callback !== "function") throw new Error("Event callback must be a function");
        if (!this._listeners.has(event)) this._listeners.set(event, new Set());
        this._listeners.get(event).add(callback);
        return () => this.off(event, callback);
    }

    once(event, callback) {
        const off = this.on(event, (...args) => {
            off();
            callback(...args);
        });
        return off;
    }

    off(event, callback) {
        const listeners = this._listeners.get(event);
        if (!listeners) return;
        listeners.delete(callback);
        if (listeners.size === 0) this._listeners.delete(event);
    }

    emit(event, ...args) {
        const listeners = this._listeners.get(event);
        if (!listeners) return;
        [...listeners].forEach(callback => {
            try {
                callback(...args);
            } catch (error) {
                console.error(`[events] listener for "${event}" failed`, error);
            }
        });
    }
}

window.edexEvents = new EventBus();
