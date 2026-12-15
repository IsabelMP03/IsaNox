import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { environment } from '../../environments/environment';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = auth.getToken();

  const isApiRequest = req.url.startsWith(environment.apiUrl);
  const isPublicAuthRequest =
    req.url.endsWith('/auth/login') ||
    req.url.endsWith('/api/auth/cliente/login') ||
    req.url.endsWith('/api/auth/cliente/register') ||
    req.url.endsWith('/api/catalogo');

  const requestToSend =
    token && isApiRequest && !isPublicAuthRequest
      ? req.clone({
          setHeaders: {
            Authorization: `Bearer ${token}`,
          },
        })
      : req;

  return next(requestToSend).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !isPublicAuthRequest
      ) {
        auth.logout('/login');
      }
      return throwError(() => error);
    })
  );
};
