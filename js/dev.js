// Hidden developer switch (update 6): add ?dev=1 to the URL to get Test mode controls back.
export const DEV = (() => { try { return new URLSearchParams(location.search).get('dev') === '1'; } catch (e) { return false; } })();
