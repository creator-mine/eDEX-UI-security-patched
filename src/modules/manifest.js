// Built-in modules. External plugins will register through the same registry.
window.BUILTIN_MODULES = [
    {
        id: "clock",
        name: "Clock",
        slot: "left",
        order: 10,
        factory: ({ containerId }) => new Clock(containerId)
    },
    {
        id: "sysinfo",
        name: "System info",
        slot: "left",
        order: 20,
        factory: ({ containerId }) => new Sysinfo(containerId)
    },
    {
        id: "hardwareInspector",
        name: "Hardware inspector",
        slot: "left",
        order: 30,
        factory: ({ containerId }) => new HardwareInspector(containerId)
    },
    {
        id: "cpuinfo",
        name: "CPU",
        slot: "left",
        order: 40,
        factory: ({ containerId }) => new Cpuinfo(containerId)
    },
    {
        id: "ramwatcher",
        name: "Memory",
        slot: "left",
        order: 50,
        factory: ({ containerId }) => new RAMwatcher(containerId)
    },
    {
        id: "toplist",
        name: "Processes",
        slot: "left",
        order: 60,
        factory: ({ containerId }) => new Toplist(containerId)
    },
    {
        id: "netstat",
        name: "Network status",
        slot: "right",
        order: 10,
        factory: ({ containerId }) => new Netstat(containerId)
    },
    {
        id: "globe",
        name: "Network globe",
        slot: "right",
        order: 20,
        factory: ({ containerId }) => new LocationGlobe(containerId)
    },
    {
        id: "conninfo",
        name: "Connection info",
        slot: "right",
        order: 30,
        factory: ({ containerId }) => new Conninfo(containerId)
    },
    {
        id: "gpuinfo",
        name: "GPU",
        slot: "right",
        order: 40,
        factory: ({ containerId }) => new GpuInfo(containerId)
    },
    {
        id: "diskusage",
        name: "Disks",
        slot: "right",
        order: 50,
        factory: ({ containerId }) => new DiskUsage(containerId)
    },
    {
        id: "thermals",
        name: "Thermals",
        slot: "right",
        order: 60,
        factory: ({ containerId }) => new Thermals(containerId)
    },
    {
        // Mounted only while an Evangelion theme is active (see _renderer.js initUI).
        id: "evaHud",
        name: "EVA HUD (Evangelion)",
        slot: "right",
        order: 5,
        evaOnly: true,
        factory: ({ containerId }) => new EvaHud(containerId)
    }
];
