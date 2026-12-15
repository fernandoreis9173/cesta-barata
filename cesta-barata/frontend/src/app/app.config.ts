import { ApplicationConfig, LOCALE_ID, provideZoneChangeDetection } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { registerLocaleData } from '@angular/common';
import localePt from '@angular/common/locales/pt';
import { providePrimeNG } from 'primeng/config';
import { routes } from './app.routes';
import { TemaCestaBarata, TRADUCAO_PT_BR } from './tema';

registerLocaleData(localePt);

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideHttpClient(),
    provideRouter(routes, withComponentInputBinding()),
    provideAnimationsAsync(), // o PrimeNG usa as animações do Angular
    providePrimeNG({
      theme: {
        preset: TemaCestaBarata,
        options: { darkModeSelector: 'system' }, // segue o tema claro/escuro do sistema, como o resto da tela
      },
      translation: TRADUCAO_PT_BR,
    }),
    { provide: LOCALE_ID, useValue: 'pt-BR' }, // R$ 39,90 e datas dd/MM
  ],
};
