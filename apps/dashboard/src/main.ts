import { mount } from 'svelte';
import '../../../style.css';
import '../../../feed.css';
import App from './App.svelte';

mount(App, { target: document.getElementById('app')! });
