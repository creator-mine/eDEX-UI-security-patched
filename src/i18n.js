(function() {
    let language = "en";

    try {
        const settings = window.edex.settings.load();
        language = settings.language || "en";
    } catch (error) {
        language = "en";
    }

    const dictionaries = {};
    ["en", "ru"].forEach(lang => {
        try {
            dictionaries[lang] = window.edex.assets.readJSON(`i18n/${lang}.json`);
        } catch (error) {
            dictionaries[lang] = {};
        }
    });

    window.i18n = { language, dictionaries };
    window.t = (key, fallback, vars) => {
        const dictionary = dictionaries[language] || {};
        let text = dictionary[key] !== undefined ? dictionary[key] : (fallback !== undefined ? fallback : key);
        if (vars && typeof vars === "object") {
            Object.keys(vars).forEach(name => {
                text = String(text).split("{" + name + "}").join(vars[name]);
            });
        }
        return text;
    };
})();
