import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { OverlayPage } from './pages/OverlayPage';
import './index.css';

const isOverlayRoute = window.location.hash.replace(/^#/, '').startsWith('/overlay');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{isOverlayRoute ? <OverlayPage /> : <App />}</React.StrictMode>
);
