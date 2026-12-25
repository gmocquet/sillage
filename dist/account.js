// Built from src/account.ts with node build.mjs
import * as auth from './spotify.js';
export class Account {
    name = '';
    serial = 0;
    button;
    text;
    setup;
    menu;
    reset;
    constructor(button, text, setup, menu, reset){
        this.button = button;
        this.text = text;
        this.setup = setup;
        this.menu = menu;
        this.reset = reset;
        button.onclick = ()=>this.open();
        this.render();
    }
    render() {
        const connected = auth.authorized();
        if (!connected) this.name = '';
        const label = connected ? this.name || auth.cachedName() || 'Compte Spotify' : 'Se connecter';
        this.text.textContent = label;
        this.button.classList.toggle('connected', connected);
        this.button.title = connected ? label + ' · Compte Spotify' : 'Se connecter à Spotify';
        this.button.setAttribute('aria-label', this.button.title);
        this.button.disabled = false;
    }
    async refresh() {
        const serial = ++this.serial;
        this.render();
        if (!auth.authorized()) return;
        try {
            const name = await auth.profile();
            if (serial === this.serial && auth.authorized()) this.name = name;
        } catch  {
            if (serial === this.serial && !auth.authorized()) this.reset();
        }
        if (serial === this.serial) this.render();
    }
    open() {
        if (!auth.authorized()) return this.signIn();
        this.menu(this.name || auth.cachedName() || 'Compte Spotify');
    }
    async signIn() {
        if (auth.needsSetup() || window.self !== window.top || /ChatGPT/i.test(navigator.userAgent)) return this.setup();
        this.button.disabled = true;
        this.text.textContent = 'Connexion…';
        try {
            await auth.authorize(auth.getClientId());
            this.render();
        } catch (e) {
            this.render();
            this.setup(e.message);
        }
    }
    signOut() {
        this.close(auth.signOut);
    }
    logout() {
        this.close(auth.logout);
    }
    close(end) {
        ++this.serial;
        this.name = '';
        end();
        this.render();
        this.reset();
    }
}
