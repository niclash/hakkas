/* SPDX-License-Identifier: GPL-2.0-only */
/*
 * Included first in every file of a Linux package build (cmake/HakkasDesktop.cmake): takes the
 * versions of two C library functions that glibc before 2.38 has too, so that a package made on
 * a new system runs on Debian 12, Ubuntu 22.04 and RHEL 9 (glibc 2.34 and later). Before 2.38,
 * fmod also sets errno and sscanf does not read 0b binary integers; hakkas uses neither.
 */
#if defined(__x86_64__)
__asm__(".symver fmod, fmod@GLIBC_2.2.5");
__asm__(".symver __isoc23_sscanf, __isoc99_sscanf@GLIBC_2.7");
#elif defined(__aarch64__)
__asm__(".symver fmod, fmod@GLIBC_2.17");
__asm__(".symver __isoc23_sscanf, __isoc99_sscanf@GLIBC_2.17");
#endif
