class AudioManager {
    constructor() {
        const {Howl, Howler} = window;

        if (window.settings.audio === true) {
            if(window.settings.disableFeedbackAudio === false) {
                this.stdout = new Howl({
                    src: [window.edex.assets.url("audio/stdout.wav")],
                    volume: 0.4
                });
                this.stdin = new Howl({
                    src: [window.edex.assets.url("audio/stdin.wav")],
                    volume: 0.4
                });
                this.folder = new Howl({
                    src: [window.edex.assets.url("audio/folder.wav")]
                });
                this.granted = new Howl({
                    src: [window.edex.assets.url("audio/granted.wav")]
                });
            }
            this.keyboard = new Howl({
                src: [window.edex.assets.url("audio/keyboard.wav")]
            });
            this.theme = new Howl({
                src: [window.edex.assets.url("audio/theme.wav")]
            });
            this.expand = new Howl({
                src: [window.edex.assets.url("audio/expand.wav")]
            });
            this.panels = new Howl({
                src: [window.edex.assets.url("audio/panels.wav")]
            });
            this.scan = new Howl({
                src: [window.edex.assets.url("audio/scan.wav")]
            });
            this.denied = new Howl({
                src: [window.edex.assets.url("audio/denied.wav")]
            });
            this.info = new Howl({
                src: [window.edex.assets.url("audio/info.wav")]
            });
            this.alarm = new Howl({
                src: [window.edex.assets.url("audio/alarm.wav")]
            });
            this.error = new Howl({
                src: [window.edex.assets.url("audio/error.wav")]
            });

            Howler.volume(window.settings.audioVolume);
        } else {
            Howler.volume(0.0);
        }

        // Return a proxy to avoid errors if sounds aren't loaded
        return new Proxy(this, {
            get: (target, sound) => {
                if (sound in target) {
                    return target[sound];
                } else {
                    return {
                        play: () => {return true;}
                    }
                }
            }
        });
    }
}

module.exports = {
    AudioManager
};
