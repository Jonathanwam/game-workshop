// Must be imported first: esbuild reads ESBUILD_BINARY_PATH when it is loaded, and an executable
// cannot be started from inside app.asar.
import { app } from 'electron';
import path from 'node:path';

if (app.isPackaged) process.env.ESBUILD_BINARY_PATH = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe');
