/// <reference types="astro/client" />
declare namespace App {
  interface Locals {
    site: ReturnType<typeof import('./lib/site-data.js').createSiteData>;
  }
}
