registerEdexPlugin(api => {
    api.registerWidget({
        id: "clock",
        name: "Plugin clock",
        slot: "right",
        order: 5,
        render: container => {
            container.innerHTML = `
                <div class="hello-widget">
                    <h1>PLUGIN</h1>
                    <h2 class="hello-time">--:--:--</h2>
                    <button class="hello-button">Say hello in terminal</button>
                </div>`;

            const time = container.querySelector(".hello-time");
            const tick = () => {
                time.textContent = new Date().toLocaleTimeString();
            };
            tick();
            const interval = setInterval(tick, 1000);

            const button = container.querySelector(".hello-button");
            const onClick = () => api.terminal.run("echo Hello from plugin");
            button.addEventListener("click", onClick);

            return {
                destroy: () => {
                    clearInterval(interval);
                    button.removeEventListener("click", onClick);
                }
            };
        }
    });

    api.registerCommand({
        id: "say-hello",
        name: "Say hello from plugin",
        run: () => api.terminal.run("echo Hello from plugin")
    });

    api.log("hello-world loaded");
});
