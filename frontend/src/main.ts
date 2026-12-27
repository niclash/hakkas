// SPDX-License-Identifier: GPL-2.0-only
import './assets/hakkas.css'
import './components/model'

import { createApp } from 'vue'
import App from './App.vue'
import {settleTheme} from './theme'


settleTheme().catch(e => console.log("No theme list:", e));
createApp(App).mount('#app')
