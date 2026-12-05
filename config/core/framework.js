/**
 * Framework level code lol
 */
const { version } = require("../../package.json");

module.exports = {
    frameName: "Lumina", // Framework Name
    frameVer: `${version}`, // Version of the framework
    frameID: 32, // Framework version ID
    updateSource: "https://raw.githubusercontent.com/Nexint-Labs/Lumina/refs/heads/main", // prolly dont change this unless you know what ur doing
    lumeTheme: {
        primary: "#00FFFF",
        secondary: "#FF00FF",
        accent: "#FF66CC",
        accentSecondary: "#66CCFF"
    },
    expectedFiles: 25,
    
    // Legacy
    updateURL: "", // if apps rely on an updateURL
}