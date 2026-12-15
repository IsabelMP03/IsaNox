import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { map, Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { CatalogoProducto } from '../models/isanox.models';

@Injectable({
  providedIn: 'root',
})
export class CatalogoService {
  private readonly http = inject(HttpClient);
  readonly baseUrl = environment.apiUrl;

  /** Buscador compartido entre la barra superior de la tienda y TiendaComponent */
  readonly searchTerm = signal('');

  getCatalogo(): Observable<CatalogoProducto[]> {
    return this.http.get<CatalogoProducto[]>(`${this.baseUrl}/api/catalogo`).pipe(
      map((productos) =>
        productos
          .map((p) => ({
            ...p,
            imagen_url: this.resolveImageUrl(p.imagen_url),
            variantes: (p.variantes || []).map((v) => ({
              ...v,
              imagen_url: this.resolveImageUrl(v.imagen_url),
            })),
          }))
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }))
      )
    );
  }

  resolveImageUrl(url?: string | null): string | null {
    if (!url) return null;
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return url;
    }
    return `${this.baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
  }
}
