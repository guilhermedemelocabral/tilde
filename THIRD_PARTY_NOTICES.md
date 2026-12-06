# Avisos de terceiros

O Tilde é distribuído sob a licença MIT (arquivo [`LICENSE`](LICENSE)). O binário `pier` e o APK levam
embutido código de terceiros. Este arquivo lista esse código, parte por parte, e reproduz os avisos de
direitos e os textos de licença que acompanham cada componente. Os textos em inglês foram copiados dos
arquivos de licença dos próprios pacotes, sem alteração.

O que cada arquivo distribuído leva:

- binário `pier` (Windows e Linux): a parte 1 (motor) e a parte 2 (tela), porque a tela vai embutida no motor;
- APK: as partes 1 e 2, dentro de `lib/<abi>/libpier.so`, e a parte 3 (bibliotecas Android).

De onde vem a versão de cada componente:

- motor: os dois módulos externos estão travados em `motor/go.mod`. A distribuição do Go é a go1.27.0, a
  versão da linha `go` desse arquivo, e as cópias de `golang.org/x/*` de dentro da biblioteca padrão têm
  as versões que essa distribuição traz;
- tela: `@xterm/xterm`, `@xterm/addon-fit` e `vite` estão travados em `ui/package-lock.json`. Os outros
  componentes da tabela da tela não têm versão própria registrada;
- Android: `android/app/build.gradle.kts` declara duas bibliotecas (`androidx.core:core` e
  `androidx.activity:activity`) e `android/build.gradle.kts` declara a versão do Kotlin. As demais são
  resolvidas pelo Gradle a partir dessas declarações, na data do build, sem arquivo de trava. A tabela
  da parte 3 traz a resolução de quando este arquivo foi escrito.

Os identificadores de licença seguem a lista SPDX.

## 1. Motor (Go)

Módulos ligados no binário para `linux/amd64`, `linux/arm64` e `windows/amd64`.

| Componente | Versão | Licença (SPDX) | Origem |
|---|---|---|---|
| Go: runtime e biblioteca padrão | go1.27.0 | BSD-3-Clause | https://go.dev/dl/ |
| golang.org/x/crypto, cópia que vem dentro da biblioteca padrão do Go | v0.52.1-0.20260526024921-9beb694f9766 | BSD-3-Clause | golang.org/x/crypto |
| golang.org/x/net, cópia que vem dentro da biblioteca padrão do Go | v0.55.1-0.20260731170536-c1d18010be90 | BSD-3-Clause | golang.org/x/net |
| golang.org/x/sys, cópia que vem dentro da biblioteca padrão do Go (só o pacote `cpu`, e só nos binários para amd64) | v0.45.0 | BSD-3-Clause | golang.org/x/sys |
| golang.org/x/text, cópia que vem dentro da biblioteca padrão do Go | v0.37.0 | BSD-3-Clause | golang.org/x/text |
| github.com/coder/websocket | v1.8.15 | ISC | https://github.com/coder/websocket |
| golang.org/x/crypto | v0.58.0 | BSD-3-Clause | https://go.googlesource.com/crypto |

Os arquivos `LICENSE` e `PATENTS` da distribuição do Go, das quatro cópias de `golang.org/x/*` que vêm
dentro dela e do módulo `golang.org/x/crypto` v0.58.0 são iguais byte a byte, por isso aparecem uma vez só.

### Go e golang.org/x/*: BSD-3-Clause

Arquivo `LICENSE`:

```text
Copyright 2009 The Go Authors.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * Neither the name of Google LLC nor the names of its
contributors may be used to endorse or promote products derived from
this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

Arquivo `PATENTS`, que acompanha o `LICENSE`:

```text
Additional IP Rights Grant (Patents)

"This implementation" means the copyrightable works distributed by
Google as part of the Go project.

Google hereby grants to You a perpetual, worldwide, non-exclusive,
no-charge, royalty-free, irrevocable (except as stated in this section)
patent license to make, have made, use, offer to sell, sell, import,
transfer and otherwise run, modify and propagate the contents of this
implementation of Go, where such license applies only to those patent
claims, both currently owned or controlled by Google and acquired in
the future, licensable by Google that are necessarily infringed by this
implementation of Go.  This grant does not include claims that would be
infringed only as a consequence of further modification of this
implementation.  If you or your agent or exclusive licensee institute or
order or agree to the institution of patent litigation against any
entity (including a cross-claim or counterclaim in a lawsuit) alleging
that this implementation of Go or any code incorporated within this
implementation of Go constitutes direct or contributory patent
infringement, or inducement of patent infringement, then any patent
rights granted to you under this License for this implementation of Go
shall terminate as of the date such litigation is filed.
```

### github.com/coder/websocket: ISC

Arquivo `LICENSE.txt`:

```text
Copyright (c) 2025 Coder

Permission to use, copy, modify, and distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### Avisos dentro de arquivos da biblioteca padrão do Go

Alguns arquivos-fonte da biblioteca padrão ligados no binário trazem, além do cabeçalho do Go, o aviso do
código de que derivam. Os trechos abaixo são os comentários desses arquivos, como estão na distribuição
go1.27.0.

`crypto/internal/fips140/aes/aes_generic.go` (implementação de referência do Rijndael, domínio público):

```text
// This Go implementation is derived in part from the reference
// ANSI C implementation, which carries the following notice:
//
//	rijndael-alg-fst.c
//
//	@version 3.0 (December 2000)
//
//	Optimised ANSI C code for the Rijndael cipher (now AES)
//
//	@author Vincent Rijmen <vincent.rijmen@esat.kuleuven.ac.be>
//	@author Antoon Bosselaers <antoon.bosselaers@esat.kuleuven.ac.be>
//	@author Paulo Barreto <paulo.barreto@terra.com.br>
//
//	This code is hereby placed in the public domain.
//
//	THIS SOFTWARE IS PROVIDED BY THE AUTHORS ''AS IS'' AND ANY EXPRESS
//	OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
//	WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
//	ARE DISCLAIMED.  IN NO EVENT SHALL THE AUTHORS OR CONTRIBUTORS BE
//	LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
//	CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
//	SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR
//	BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
//	WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE
//	OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE,
//	EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

`crypto/internal/fips140/edwards25519/scalar.go` (fiat-crypto):

```text
// The field implementation in scalar_fiat.go is generated by the fiat-crypto
// project (https://github.com/mit-plv/fiat-crypto) at version v0.0.9 (23d2dbc)
// from a formally verified model.
//
// fiat-crypto code comes under the following license.
//
//     Copyright (c) 2015-2020 The fiat-crypto Authors. All rights reserved.
//
//     Redistribution and use in source and binary forms, with or without
//     modification, are permitted provided that the following conditions are
//     met:
//
//         1. Redistributions of source code must retain the above copyright
//         notice, this list of conditions and the following disclaimer.
//
//     THIS SOFTWARE IS PROVIDED BY the fiat-crypto authors "AS IS"
//     AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
//     THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
//     PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL Berkeley Software Design,
//     Inc. BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
//     EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
//     PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
//     PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
//     LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
//     NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
//     SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

`crypto/internal/fips140/nistec/p256_ordinv.go` (fiat-crypto):

```text
// https://mit-plv.github.io/fiat-crypto/
//
//	 Copyright (c) 2015-2020 the fiat-crypto authors (see the AUTHORS file)
//	 All rights reserved.
//
//	 Redistribution and use in source and binary forms, with or without
//	 modification, are permitted provided that the following conditions are
//	 met:
//
//	 	1. Redistributions of source code must retain the above copyright
//	 	notice, this list of conditions and the following disclaimer.
//
//	 THIS SOFTWARE IS PROVIDED BY the fiat-crypto authors "AS IS"
//	 AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
//	 THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
//	 PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL Berkeley Software Design,
//	 Inc. BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
//	 EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
//	 PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
//	 PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
//	 LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
//	 NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
//	 SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

`runtime/memmove_amd64.s` (Inferno; só nos binários para amd64):

```text
// Derived from Inferno's libkern/memmove-386.s (adapted for amd64)
// https://bitbucket.org/inferno-os/inferno-os/src/master/libkern/memmove-386.s
//
//         Copyright © 1994-1999 Lucent Technologies Inc. All rights reserved.
//         Revisions Copyright © 2000-2007 Vita Nuova Holdings Limited (www.vitanuova.com).  All rights reserved.
//         Portions Copyright 2009 The Go Authors. All rights reserved.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.  IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
```

`math/exp_amd64.s` (SLEEF, domínio público; só nos binários para amd64):

```text
// The original code and the constants below are from the author's
// implementation available at http://freshmeat.net/projects/sleef.
// The README file says, "The software is in public domain.
// You can use the software without any obligation."
```

Aviso da Sun Microsystems (código vindo da biblioteca msun do FreeBSD), em:

- `math/acosh.go`
- `math/asinh.go`
- `math/atanh.go`
- `math/erf.go`
- `math/expm1.go`
- `math/j0.go`
- `math/j1.go`
- `math/jn.go`
- `math/lgamma.go`
- `math/log.go`
- `math/log1p.go`
- `math/remainder.go`
- `math/sqrt.go`

```text
// ====================================================
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//
// Developed at SunPro, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.
// ====================================================
```

Aviso da Sun Microsystems (código vindo da biblioteca msun do FreeBSD), em:

- `math/cbrt.go`

```text
// ====================================================
// Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
//
// Developed at SunSoft, a Sun Microsystems, Inc. business.
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.
// ====================================================
```

Aviso da Sun Microsystems (código vindo da biblioteca msun do FreeBSD), em:

- `math/exp.go`

```text
// ====================================================
// Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
//
// Permission to use, copy, modify, and distribute this
// software is freely granted, provided that this notice
// is preserved.
// ====================================================
```

Aviso da Cephes Math Library, em `math/atan.go`, `math/gamma.go`, `math/sin.go`, `math/tan.go` e `math/tanh.go`:

```text
// Cephes Math Library Release 2.8:  June, 2000
// Copyright 1984, 1987, 1989, 1992, 2000 by Stephen L. Moshier
//
// The readme file at http://netlib.sandia.gov/cephes/ says:
//    Some software in this archive may be from the book _Methods and
// Programs for Mathematical Functions_ (Prentice-Hall or Simon & Schuster
// International, 1989) or from the Cephes Mathematical Library, a
// commercial product. In either event, it is copyrighted by the author.
// What you see here may be used freely but it comes with no support or
// guarantee.
```

## 2. Tela (pacote gerado pelo Vite, embutido no motor)

O que entra no pacote final, além do código do próprio projeto.

| Componente | Versão | Licença (SPDX) | Origem |
|---|---|---|---|
| @xterm/xterm | 6.0.0 | MIT | https://github.com/xtermjs/xterm.js |
| Código do Visual Studio Code incluído no @xterm/xterm (pasta `src/vs/base` do pacote) | não declarada no pacote | MIT | Microsoft Corporation |
| @xterm/addon-fit | 0.11.0 | MIT | https://github.com/xtermjs/xterm.js/tree/master/addons/addon-fit |
| vite: só o código de apoio que ele acrescenta ao pacote (carga de módulos e de partes) | 8.3.5 | MIT | https://github.com/vitejs/vite |
| Lucide: traços de ícones copiados para `ui/src/icons.ts` | não registrada no código | ISC | https://github.com/lucide-icons/lucide |
| Feather: trecho do traço do ícone de clipe em `ui/src/icons.ts` | não registrada no código | MIT | https://github.com/feathericons/feather |

A tela usa as fontes do sistema: o pacote não leva arquivo de fonte. Os ícones são SVG escritos em
`ui/src/icons.ts`. O traço da engrenagem é igual ao do ícone `settings` do Lucide (conferido com o pacote
`lucide-static` 0.400.0), e o ícone de recarregar segue de perto o `rotate-cw` do mesmo conjunto.

O ícone de clipe segue de perto o `paperclip`, desenho que existe no Feather e no Lucide. Com os números
arredondados a uma casa, cinco dos oito trechos do traço casam com o `paperclip` dos dois conjuntos, dois
só com o do Lucide (`lucide-static` 0.400.0) e um, o arco `a4 4 0 0 1 5.7 5.7`, só com o do Feather
(`feather-icons` 4.29.2). Por isso os dois conjuntos estão na tabela, cada um com o seu aviso.

### @xterm/xterm: MIT

Arquivo `LICENSE`:

```text
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

Cabeçalho do arquivo incluído no pacote (`lib/xterm.mjs`; o `lib/addon-fit.mjs` traz o mesmo):

```text
/**
 * Copyright (c) 2014-2024 The xterm.js authors. All rights reserved.
 * @license MIT
 *
 * Copyright (c) 2012-2013, Christopher Jeffrey (MIT License)
 * @license MIT
 *
 * Originally forked from (with the author's permission):
 *   Fabrice Bellard's javascript vt100 for jslinux:
 *   http://bellard.org/jslinux/
 *   Copyright (c) 2011 Fabrice Bellard
 */
/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
```

O segundo bloco desse cabeçalho é o aviso do código do Visual Studio Code. Ele cita um `License.txt` que
não vem no pacote `@xterm/xterm`; a licença declarada é a MIT, a mesma do texto acima.

### @xterm/addon-fit: MIT

Arquivo `LICENSE`:

```text
Copyright (c) 2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### vite: MIT

Seção "Vite core license" do arquivo `LICENSE.md`:

```text
Vite is released under the MIT license:

MIT License

Copyright (c) 2019-present, VoidZero Inc. and Vite contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Lucide: ISC

Arquivo `LICENSE` do pacote `lucide-static` 0.400.0:

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### Feather: MIT

Arquivo `LICENSE` do pacote `feather-icons` 4.29.2:

```text
The MIT License (MIT)

Copyright (c) 2013-2023 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 3. Android (APK)

Bibliotecas do `genericoReleaseRuntimeClasspath`. O APK é gerado sem redução de código, então a lista
inteira vai empacotada. Os recursos de terceiros do APK (pasta `res/`) vêm de dentro dessas bibliotecas; os
recursos em `android/app/src/main/res` são do próprio projeto.

| Componente | Versão | Licença (SPDX) | Origem |
|---|---|---|---|
| androidx.activity:activity | 1.10.1 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.annotation:annotation-experimental | 1.4.1 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.annotation:annotation-jvm | 1.8.1 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.arch.core:core-common | 2.2.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.arch.core:core-runtime | 2.2.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.collection:collection-jvm | 1.4.2 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.concurrent:concurrent-futures | 1.1.0 | Apache-2.0 | http://source.android.com |
| androidx.core:core | 1.16.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.core:core-ktx | 1.16.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.core:core-viewtree | 1.0.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.interpolator:interpolator | 1.0.0 | Apache-2.0 | http://source.android.com |
| androidx.lifecycle:lifecycle-common | 2.6.2 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.lifecycle:lifecycle-livedata-core | 2.6.2 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.lifecycle:lifecycle-runtime | 2.6.2 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.lifecycle:lifecycle-viewmodel | 2.6.2 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.lifecycle:lifecycle-viewmodel-savedstate | 2.6.2 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.profileinstaller:profileinstaller | 1.4.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.savedstate:savedstate | 1.2.1 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.startup:startup-runtime | 1.1.1 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.tracing:tracing | 1.2.0 | Apache-2.0 | https://cs.android.com/androidx/platform/frameworks/support |
| androidx.versionedparcelable:versionedparcelable | 1.1.1 | Apache-2.0 | http://source.android.com |
| com.google.guava:listenablefuture | 1.0 | Apache-2.0 | https://github.com/google/guava |
| org.jetbrains:annotations | 23.0.0 | Apache-2.0 | https://github.com/JetBrains/java-annotations |
| org.jetbrains.kotlin:kotlin-stdlib | 2.2.21 | Apache-2.0 | https://github.com/JetBrains/kotlin |
| org.jetbrains.kotlin:kotlin-stdlib-jdk7 | 1.8.20 | Apache-2.0 | https://github.com/JetBrains/kotlin |
| org.jetbrains.kotlin:kotlin-stdlib-jdk8 | 1.8.20 | Apache-2.0 | https://github.com/JetBrains/kotlin |
| org.jetbrains.kotlinx:kotlinx-coroutines-android | 1.7.3 | Apache-2.0 | https://github.com/Kotlin/kotlinx.coroutines |
| org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm | 1.7.3 | Apache-2.0 | https://github.com/Kotlin/kotlinx.coroutines |
| org.jspecify:jspecify | 1.0.0 | Apache-2.0 | https://github.com/jspecify/jspecify/ |

A resolução do Gradle também passa por cinco módulos que só têm metadados e apontam para artefatos da
tabela, com a mesma licença declarada:

- `androidx.annotation:annotation` 1.8.1
- `androidx.collection:collection` 1.4.2
- `org.jetbrains.kotlin:kotlin-stdlib-common` 2.2.21
- `org.jetbrains.kotlinx:kotlinx-coroutines-bom` 1.7.3
- `org.jetbrains.kotlinx:kotlinx-coroutines-core` 1.7.3

Todos declaram a licença Apache 2.0 no POM (o `com.google.guava:listenablefuture` pelo POM pai,
`com.google.guava:guava-parent` 26.0-android). Nenhum dos artefatos traz arquivo `NOTICE` nem aviso de
direitos próprio. Os POMs indicam como responsáveis: The Android Open Source Project (`androidx.*`),
JetBrains (`org.jetbrains.kotlin:*`, `org.jetbrains.kotlinx:*` e `org.jetbrains:annotations`), o projeto
Guava, do Google (`com.google.guava:listenablefuture`), e o projeto JSpecify (`org.jspecify:jspecify`).

O texto abaixo é o `LICENSE.txt` que vem dentro de cinco dos artefatos, igual nos cinco:

- `androidx.activity:activity`
- `androidx.core:core-ktx`
- `androidx.core:core-viewtree`
- `androidx.core:core`
- `androidx.profileinstaller:profileinstaller`

Os outros artefatos não trazem arquivo de licença; vale para eles o mesmo texto, pela declaração do POM.

### Apache-2.0

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS
```

### No repositório de código, fora do APK

O repositório traz o Gradle Wrapper (`android/gradlew`, `android/gradlew.bat` e
`android/gradle/wrapper/gradle-wrapper.jar`), do projeto Gradle (https://github.com/gradle/gradle/), sob a
licença Apache-2.0, a mesma do texto acima. Ele serve para compilar e não entra no APK. Avisos dos dois
roteiros:

```text
# Copyright © 2015-2021 the original authors.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#      https://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
#
# SPDX-License-Identifier: Apache-2.0
```

```text
@rem Copyright 2015 the original author or authors.
@rem
@rem Licensed under the Apache License, Version 2.0 (the "License");
@rem you may not use this file except in compliance with the License.
@rem You may obtain a copy of the License at
@rem
@rem      https://www.apache.org/licenses/LICENSE-2.0
@rem
@rem Unless required by applicable law or agreed to in writing, software
@rem distributed under the License is distributed on an "AS IS" BASIS,
@rem WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
@rem See the License for the specific language governing permissions and
@rem limitations under the License.
@rem
@rem SPDX-License-Identifier: Apache-2.0
```
