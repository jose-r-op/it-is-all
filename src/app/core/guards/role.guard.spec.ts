import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { SupabaseService } from '../services/supabase.service';
import { roleGuard } from './role.guard';

describe('roleGuard', () => {
  let router: jasmine.SpyObj<Router>;
  let supabaseStub: { getSessionRole: jasmine.Spy };

  const dummyRoute = {} as ActivatedRouteSnapshot;
  const dummyState = {} as RouterStateSnapshot;

  function setup(sessionRole: { role: string | null; storeId: string | null }) {
    router = jasmine.createSpyObj<Router>('Router', ['createUrlTree']);
    router.createUrlTree.and.callFake((commands: unknown[]) => ({ commands } as unknown as UrlTree));
    supabaseStub = { getSessionRole: jasmine.createSpy('getSessionRole').and.resolveTo(sessionRole) };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: SupabaseService, useValue: supabaseStub }
      ]
    });
  }

  it('allows access when authenticated Supabase role matches allowedRoles', async () => {
    setup({ role: 'store_admin', storeId: 'store-1' });
    const guard = roleGuard(['store_admin']);
    const result = await TestBed.runInInjectionContext(() => guard(dummyRoute, dummyState));
    expect(result).toBeTrue();
  });

  it('allows super_admin access when role is super_admin', async () => {
    setup({ role: 'super_admin', storeId: null });
    const guard = roleGuard(['super_admin']);
    const result = await TestBed.runInInjectionContext(() => guard(dummyRoute, dummyState));
    expect(result).toBeTrue();
  });

  it('redirects to /login when there is no active session role', async () => {
    setup({ role: null, storeId: null });
    const guard = roleGuard(['super_admin']);
    await TestBed.runInInjectionContext(() => guard(dummyRoute, dummyState));
    expect(router.createUrlTree).toHaveBeenCalledWith(['/login']);
  });

  it('redirects to / when authenticated role does not match allowedRoles', async () => {
    setup({ role: 'store_admin', storeId: 'store-1' });
    const guard = roleGuard(['super_admin']);
    await TestBed.runInInjectionContext(() => guard(dummyRoute, dummyState));
    expect(router.createUrlTree).toHaveBeenCalledWith(['/']);
  });
});
