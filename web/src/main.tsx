import React from 'react';
import ReactDOM from 'react-dom/client';
import './style.css';

function App() {
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Cloudora home">
          <span className="brand-mark">C</span>
          <span>Cloudora</span>
        </a>
        <span className="web-label">WEB APP</span>
      </header>

      <section className="hero">
        <div className="eyebrow"><span className="pulse" /> YOUR PERSONAL VIDEO SPACE</div>
        <h1>Capture without<br /><span>limits.</span></h1>
        <p className="intro">
          Record from your browser and keep your videos accessible across devices.
        </p>
        <div className="notice">
          <strong>PWA foundation is ready.</strong>
          <span>Browser camera recording and cloud sync are the next integration steps.</span>
        </div>
        <p className="install-hint">
          Install Cloudora from your browser menu to use it like an app.
        </p>
      </section>
      <footer>PRIVATE BY DESIGN <span>·</span> CLOUDORA</footer>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
);
