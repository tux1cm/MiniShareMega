// Deploy ONLY in the new MiniShareMega Neon project, never either old project.
import {defineConfig} from '@neon/config/v1';

const masterKey=process.env.MINISHARE_MASTER_KEY;
const origins=process.env.MINISHARE_ALLOWED_ORIGINS;
if(!masterKey||Buffer.from(masterKey,'base64').length!==32)
  throw new Error('Supply the EXISTING MiniShareMega vault master key privately. Never generate a replacement for an existing vault.');
if(!origins)throw new Error('Set exact Web origins before deployment.');

export default defineConfig({
  functions:{
    miniapi:{
      name:'MiniShare MEGA API',
      source:'./backend/index.mjs',
      env:{
        MINISHARE_MASTER_KEY:masterKey,
        MINISHARE_ALLOWED_ORIGINS:origins,
        // Neon supplies DATABASE_URL for this branch. Optional override must
        // reference this same approved MiniShareMega database, not an old project.
        ...(process.env.MINISHARE_DATABASE_URL?{MINISHARE_DATABASE_URL:process.env.MINISHARE_DATABASE_URL}:{})
      }
    }
  }
});
