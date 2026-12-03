// Registry for built-in modules and, later, external plugins.
class ModuleRegistry {
    constructor() {
        this._definitions = new Map();
        this._instances = new Map();
        this.layout = {};
        this.slots = {
            left: "mod_column_left",
            right: "mod_column_right"
        };
    }

    register(definition) {
        if (!definition || !definition.id || typeof definition.factory !== "function") {
            throw new Error("Invalid module definition");
        }
        this._definitions.set(definition.id, {
            order: 0,
            enabled: true,
            ...definition
        });
        return this;
    }

    registerAll(definitions) {
        (definitions || []).forEach(definition => this.register(definition));
        return this;
    }

    list(slot) {
        return [...this._definitions.values()]
            .filter(definition => !slot || definition.slot === slot)
            .sort((a, b) => (a.order || 0) - (b.order || 0));
    }

    get(id) {
        return this._definitions.get(id) || null;
    }

    defaultLayout() {
        const layout = {};
        Object.keys(this.slots).forEach(slot => {
            layout[slot] = this.list(slot).filter(d => d.enabled !== false).map(d => d.id);
        });
        return layout;
    }

    normalizeLayout(layout) {
        const normalized = {};
        Object.keys(this.slots).forEach(slot => {
            const requested = Array.isArray(layout && layout[slot]) ? layout[slot] : null;
            normalized[slot] = requested
                ? requested.filter(id => this._definitions.has(id))
                : this.list(slot).filter(d => d.enabled !== false).map(d => d.id);
        });
        return normalized;
    }

    mount(id, context = {}) {
        const definition = this._definitions.get(id);
        if (!definition || definition.enabled === false) return null;

        const containerId = this.slots[definition.slot];
        const container = document.getElementById(containerId);
        if (!container) return null;

        try {
            const instance = definition.factory({
                ...context,
                id,
                slot: definition.slot,
                containerId
            });
            this._instances.set(id, instance);
            if (window.mods) window.mods[id] = instance;
            this.layout[definition.slot] = this.layout[definition.slot] || [];
            if (!this.layout[definition.slot].includes(id)) this.layout[definition.slot].push(id);
            window.edexEvents.emit("module:mounted", { id, slot: definition.slot, definition, instance });
            return instance;
        } catch (error) {
            console.error(`[modules] failed to mount "${id}"`, error);
            window.edexEvents.emit("module:error", { id, slot: definition.slot, error });
            return null;
        }
    }

    mountAll(context = {}) {
        const layout = this.normalizeLayout(
            context.layout || (context.settings && context.settings.layout) || this.defaultLayout()
        );
        const instances = {};
        window.mods = instances;
        this.layout = layout;

        Object.keys(this.slots).forEach(slot => {
            (layout[slot] || []).forEach(id => {
                const instance = this.mount(id, context);
                if (instance) instances[id] = instance;
            });
        });

        window.edexEvents.emit("modules:mounted", { instances, layout: this.layout });
        return instances;
    }

    unmount(id) {
        const instance = this._instances.get(id);
        if (!instance) return false;

        try {
            if (typeof instance.destroy === "function") instance.destroy();
        } catch (error) {
            console.error(`[modules] failed to unmount "${id}"`, error);
        }

        this._instances.delete(id);
        window.edexEvents.emit("module:unmounted", { id });
        return true;
    }

    getInstances() {
        return Object.fromEntries(this._instances);
    }
}

window.ModuleRegistry = ModuleRegistry;
