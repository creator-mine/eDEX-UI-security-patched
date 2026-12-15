class LocationGlobe {
    constructor(parentId) {
        if (!parentId) throw "Missing parameters";

        this._geodata = window.edex.assets.readJSON("misc/grid.json");
        this.ENCOM = window.ENCOM;
        this.mode = window.settings.globeMode || "live";

        // Create DOM and include lib
        this.parent = document.getElementById(parentId);
        this.parent.innerHTML += `<div id="mod_globe">
            <div id="mod_globe_innercontainer">
                <h1>${window.t("widget.worldView", "WORLD VIEW")}<i>${window.t("widget.globalNetworkMap", "GLOBAL NETWORK MAP")}</i></h1>
                <h2>${window.t("widget.endpointLatLon", "ENDPOINT LAT/LON")}<i class="mod_globe_headerInfo">0.0000, 0.0000</i></h2>
                <div id="mod_globe_canvas_placeholder"></div>
                <h3>${window.t("widget.offline", "OFFLINE")}</h3>
            </div>
        </div>`;

        this.lastgeo = {};
        this.conns = [];

        if (this.mode === "off") {
            const placeholder = document.getElementById("mod_globe_canvas_placeholder");
            if (placeholder) placeholder.innerHTML = `<div class="globe-disabled">${window.t("widget.globeOff", "GLOBE OFF")}</div>`;
            const info = document.querySelector(".mod_globe_headerInfo");
            if (info) info.innerText = window.t("widget.disabled", "(DISABLED)");
            const status = document.querySelector("#mod_globe_innercontainer > h3");
            if (status) status.innerText = window.t("widget.globeDisabled", "GLOBE DISABLED");
            return;
        }


        setTimeout(() => {
            let container = document.getElementById("mod_globe_innercontainer");
            let placeholder = document.getElementById("mod_globe_canvas_placeholder");

            // Create Globe
            this.globe = new this.ENCOM.Globe(placeholder.offsetWidth, placeholder.offsetHeight, {
                font: window.theme.cssvars.font_main,
                data: [],
                tiles: this._geodata.tiles,
                baseColor: window.theme.globe.base || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                markerColor: window.theme.globe.marker || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                pinColor: window.theme.globe.pin || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                satelliteColor: window.theme.globe.satellite || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                scale: 1.1,
                viewAngle: 0.630,
                dayLength: 1000 * 45,
                introLinesDuration: 2000,
                introLinesColor: window.theme.globe.marker || `rgb(${window.theme.r},${window.theme.g},${window.theme.b})`,
                maxPins: 300,
                maxMarkers: 100
            });

            // Place Globe
            placeholder.remove();
            container.append(this.globe.domElement);

            this.bakeGlobe = () => {
                try {
                    this._baking = true;
                    const canvas = this.globe.renderer.domElement;
                    const width = canvas.width;
                    const height = canvas.height;
                    const totalFrames = 72;
                    const baseAngle = this.globe.cameraAngle || 0;
                    const frames = [];

                    for (let i = 0; i < totalFrames; i++) {
                        const angle = baseAngle + (2 * Math.PI * i) / totalFrames;
                        this.globe.cameraAngle = angle;
                        this.globe.camera.position.x = this.globe.cameraDistance * Math.cos(angle) * Math.cos(this.globe.viewAngle);
                        this.globe.camera.position.y = Math.sin(this.globe.viewAngle) * this.globe.cameraDistance;
                        this.globe.camera.position.z = this.globe.cameraDistance * Math.sin(angle) * Math.cos(this.globe.viewAngle);
                        this.globe.camera.lookAt(this.globe.scene.position);
                        this.globe.renderer.render(this.globe.scene, this.globe.camera);
                        const dataUrl = canvas.toDataURL("image/png");
                        if (!dataUrl || dataUrl.length < 5000) throw new Error("Globe frame is blank");
                        frames.push(dataUrl);
                    }

                    const player = document.createElement("canvas");
                    player.id = "mod_globe_baked";
                    player.width = width;
                    player.height = height;
                    player.style.width = "100%";
                    player.style.height = "100%";
                    const context = player.getContext("2d");
                    const images = frames.map(dataUrl => {
                        const image = new Image();
                        image.src = dataUrl;
                        return image;
                    });

                    canvas.replaceWith(player);
                    this._baked = true;
                    this._animate = null;

                    let frame = 0;
                    this._bakeTimer = setInterval(() => {
                        const image = images[frame];
                        if (image.complete && image.naturalWidth > 0) {
                            context.clearRect(0, 0, width, height);
                            context.drawImage(image, 0, 0, width, height);
                        }
                        frame = (frame + 1) % images.length;
                    }, 120);

                    try {
                        this.globe.renderer.dispose();
                    } catch (error) {
                        // ignore
                    }

                    document.querySelector(".mod_globe_headerInfo").innerText = window.t("widget.beautyMode", "BEAUTY MODE");
                    document.querySelector("#mod_globe_innercontainer > h3").innerText = window.t("widget.idle", "IDLE");
                } catch (error) {
                    console.warn("Globe bake failed, falling back to low FPS", error);
                    this._baking = false;
                    this._baked = false;
                    document.querySelector(".mod_globe_headerInfo").innerText = window.t("widget.beautyMode", "BEAUTY MODE");
                    this._animate();
                }
            };

            // Init animations
            this._animate = () => {
                if (window.mods.globe._baking) return;
                if (window.mods.globe.globe) {
                    window.mods.globe.globe.tick();
                }
                if (window.mods.globe._animate) {
                    const fps = window.mods.globe.mode === "beauty" ? 12 : 30;
                    setTimeout(() => {
                        try {
                            requestAnimationFrame(window.mods.globe._animate);
                        } catch(e) {
                            // We probably got caught in a theme change. Print it out but everything should keep running fine.
                            console.warn(e);
                        }
                    }, 1000 / fps);
                }
            };
            this.globe.init(window.theme.colors.light_black, () => {
                if (this.mode === "beauty") {
                    // Let the intro animation finish, then bake a full globe.
                    this._animate();
                    setTimeout(() => {
                        this._animate = null;
                        this.bakeGlobe();
                    }, 4500);
                } else {
                    this._animate();
                }
                window.audioManager.scan.play();
            });

            // resize handler
            this.resizeHandler = () => {
                if (this._baked) return;
                let canvas = document.querySelector("div#mod_globe canvas");
                if (!canvas || !this.globe || !this.globe.camera) return;
                window.mods.globe.globe.camera.aspect = canvas.offsetWidth / canvas.offsetHeight;
                window.mods.globe.globe.camera.updateProjectionMatrix();
                window.mods.globe.globe.renderer.setSize(canvas.offsetWidth, canvas.offsetHeight);
            };
            window.addEventListener("resize", this.resizeHandler);

            // Connections
            this.conns = [];
            this.addConn = ip => {
                let data = null;
                try {
                    data = window.mods.netstat.geoLookup.get(ip);
                } catch {
                    // do nothing
                }
                let geo = (data !== null ? data.location : {});
                if (geo.latitude && geo.longitude) {
                    const lat = Number(geo.latitude);
                    const lon = Number(geo.longitude);
                    window.mods.globe.conns.push({
                        ip,
                        pin: window.mods.globe.globe.addPin(lat, lon, "", 1.2),
                    });
                }
            };
            this.removeConn = ip => {
                let index = this.conns.findIndex(x => x.ip === ip);
                this.conns[index].pin.remove();
                this.conns.splice(index, 1);
            };

            // Add random satellites
            let constellation = [];
            for(var i = 0; i< 2; i++){
                for(var j = 0; j< 3; j++){
                    constellation.push({
                        lat: 50 * i - 30 + 15 * Math.random(),
                        lon: 120 * j - 120 + 30 * i,
                        altitude: Math.random() * (1.7 - 1.3) + 1.3
                    });
                }
            }

            this.globe.addConstellation(constellation);
        }, 2000);

        // Init updaters when intro animation is done
        setTimeout(() => {
            if (this.mode !== "live") return;

            this.updateLoc();
            this.locUpdater = setInterval(() => {
                this.updateLoc();
            }, window.edexPoll(1000));

            this.updateConns();
            this.connsUpdater = setInterval(() => {
                this.updateConns();
            }, window.edexPoll(3000));
        }, 4000);
    }

    addRandomConnectedMarkers() {
        const randomLat = this.getRandomInRange(40, 90, 3);
        const randomLong = this.getRandomInRange(-180, 0, 3);
        this.globe.addMarker(randomLat, randomLong, '');
        this.globe.addMarker(randomLat - 20, randomLong + 150, '', true);
    }
    addTemporaryConnectedMarker(ip) {
        let data = window.mods.netstat.geoLookup.get(ip);
        let geo = (data !== null ? data.location : {});
        if (geo.latitude && geo.longitude) {
            const lat = Number(geo.latitude);
            const lon = Number(geo.longitude);

            window.mods.globe.conns.push({
                ip,
                pin: window.mods.globe.globe.addPin(lat, lon, "", 1.2)
            });
            let mark = window.mods.globe.globe.addMarker(lat, lon, '', true);
            setTimeout(() => {
                mark.remove();
            }, 3000);
        }
    }
    removeMarkers() {
        this.globe.markers.forEach(marker => { marker.remove(); });
        this.globe.markers = [];
    }
    removePins() {
        this.globe.pins.forEach(pin => {
            pin.remove();
        });
        this.globe.pins = [];
    }
    getRandomInRange(from, to, fixed) {
        return (Math.random() * (to - from) + from).toFixed(fixed) * 1;
    }
    updateLoc() {
        if (window.mods.netstat.offline) {
            document.querySelector("div#mod_globe").setAttribute("class", "offline");
            document.querySelector("i.mod_globe_headerInfo").innerText = "(" + window.t("widget.offline", "OFFLINE") + ")";

            this.removePins();
            this.removeMarkers();
            this.conns = [];
            this.lastgeo = {
                latitude: 0,
                longitude: 0
            };
        } else {
            this.updateConOnlineConnection().then(() => {
                document.querySelector("div#mod_globe").setAttribute("class", "");
            }).catch(() => {
                document.querySelector("i.mod_globe_headerInfo").innerText = window.t("widget.unknown", "UNKNOWN");
            })
        }
    }
    async updateConOnlineConnection() {
        let newgeo = window.mods.netstat.ipinfo.geo;
        newgeo.latitude = Math.round(newgeo.latitude*10000)/10000;
        newgeo.longitude = Math.round(newgeo.longitude*10000)/10000;

        if (newgeo.latitude !== this.lastgeo.latitude || newgeo.longitude !== this.lastgeo.longitude) {

            document.querySelector("i.mod_globe_headerInfo").innerText = `${newgeo.latitude}, ${newgeo.longitude}`;
            this.removePins();
            this.removeMarkers();
            //this.addRandomConnectedPoints();
            this.conns = [];

            this._locPin = this.globe.addPin(newgeo.latitude, newgeo.longitude, "", 1.2);
            this._locMarker = this.globe.addMarker(newgeo.latitude, newgeo.longitude, "", false, 1.2);
        }

        this.lastgeo = newgeo;
        document.querySelector("div#mod_globe").setAttribute("class", "");
    }
    updateConns() {
        if (!window.mods.globe.globe || window.mods.netstat.offline) return false;
        window.edex.telemetry.snapshot(["connections"]).then(snapshot => {
            const conns = (snapshot && snapshot.connections && snapshot.connections.list) || [];
            let newconns = [];
            conns.forEach(conn => {
                let ip = conn.peeraddress;
                let state = conn.state;
                if (state === "ESTABLISHED" && ip !== "0.0.0.0" && ip !== "127.0.0.1" && ip !== "::") {
                    newconns.push(ip);
                }
            });

            this.conns.forEach(conn => {
                if (newconns.indexOf(conn.ip) !== -1) {
                    newconns.splice(newconns.indexOf(conn.ip), 1);
                } else {
                    this.removeConn(conn.ip);
                }
            });

            newconns.forEach(ip => {
                this.addConn(ip);
            });
        });
    }
}

module.exports = {
    LocationGlobe
};
