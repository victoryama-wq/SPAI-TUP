import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
/** Compatibility view only. The former laboratory route redirects to Recovery. */
@Component({
  selector:'spai-copy-simulation',
  imports:[RouterLink],
  template:`
    <a routerLink="/bitacora/recuperacion" [queryParams]="{seccion:'copias'}">ABRIR CONTROL DE COPIAS</a>
  `,
  styles:[`
    :host{display:block}
    a{font-weight:800;color:#174b9b;text-decoration:none;border:1px solid #bcd1f3;border-radius:8px;padding:12px 16px;background:#fff}
  `],
})
export class CopySimulationPageComponent {}
