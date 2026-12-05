const delay = async ms => {
    const max = 2147483647;

    while (ms > max) {
        await new Promise(resolve => setTimeout(resolve, max));
        ms -= max;
    }

    await new Promise(resolve => setTimeout(resolve, ms));
};

module.exports = delay;