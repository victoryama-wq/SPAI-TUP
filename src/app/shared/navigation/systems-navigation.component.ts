import { Component, ElementRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';

interface NavigationItem {
  label: string;
  path: string;
  icon: string;
  moduleKey: string;
}

interface NavigationSection {
  id: string;
  label: string;
  icon: string;
  items: readonly NavigationItem[];
}

const SECTIONS = [
  { id: 'dashboard', label: 'Dashboard', modules: ['dashboard'], icon: '' },
  {
    id: 'administracion', label: 'Administración',
    modules: ['usuarios', 'ciclos', 'nomenclaturas'],
    icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  },
  {
    id: 'planeacion', label: 'Planeación académica',
    modules: ['grupos', 'docentes', 'asignaturas', 'asignaciones', 'ligasMeet'],
    icon: 'M12 5v16M3 3h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5v16h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z',
  },
  { id: 'solicitudes', label: 'Solicitudes', modules: ['solicitudes'], icon: '' },
  { id: 'moodle', label: 'Moodle', modules: ['moodle'], icon: '' },
  { id: 'bitacora', label: 'Bitácora', modules: ['bitacora'], icon: '' },
];

@Component({
  selector: 'spai-systems-navigation',
  imports: [RouterLink, RouterLinkActive],
  templateUrl: './systems-navigation.component.html',
  styleUrl: './systems-navigation.component.css',
  host: {
    '(document:click)': 'closeOutside($event)',
    '(document:focusin)': 'closeOutside($event)',
    '(keydown.escape)': 'closeWithFocus($event)',
  },
})
export class SystemsNavigationComponent {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly router = inject(Router);
  private readonly currentUrl = signal(this.router.url);

  readonly items = input.required<readonly NavigationItem[]>();
  readonly opened = output<void>();
  readonly openSection = signal<string | null>(null);
  readonly sections = computed<NavigationSection[]>(() => {
    const items = this.items();
    const sections = SECTIONS.map((section) => ({
      ...section,
      items: items.filter((item) => section.modules.includes(item.moduleKey)),
    })).filter((section) => section.items.length > 0);
    const knownModules = new Set(SECTIONS.flatMap((section) => section.modules));

    return [
      ...sections,
      ...items.filter((item) => !knownModules.has(item.moduleKey)).map((item) => ({
        id: item.moduleKey, label: item.label, icon: item.icon, items: [item],
      })),
    ];
  });

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.currentUrl.set(event.urlAfterRedirects);
        this.close();
      }
    });
    effect(() => {
      this.items();
      this.close();
    });
  }

  isActive(section: NavigationSection): boolean {
    const path = this.currentUrl().split(/[?#]/)[0];
    return section.items.some((item) => path === item.path ||
      (item.path !== '/' && path.startsWith(`${item.path}/`)));
  }

  toggle(id: string): void {
    const next = this.openSection() === id ? null : id;
    this.openSection.set(next);
    if (next) this.opened.emit();
  }

  close(): void {
    this.openSection.set(null);
  }

  closeOutside(event: Event): void {
    const id = this.openSection();
    if (!id) return;
    const trigger = this.element.nativeElement.querySelector(`#systems-trigger-${id}`);
    if (!trigger?.closest('.nav-section')?.contains(event.target as Node)) this.close();
  }

  closeWithFocus(event: Event): void {
    if (!this.openSection()) return;
    const trigger = this.element.nativeElement.querySelector<HTMLButtonElement>('button[aria-expanded="true"]');
    this.close();
    trigger?.focus();
    event.preventDefault();
    event.stopPropagation();
  }
}
