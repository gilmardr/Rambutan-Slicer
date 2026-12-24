# Histórico de versões

Cada versão lista o que há de novo e o que foi corrigido em relação à anterior.
A seção da versão também vira o texto da release no GitHub.

## [Não lançado]

### Todas as plataformas

- Corrigido o congelamento da janela ao gerar suportes automáticos em modelos com muitos triângulos. O modelo era convertido inteiro em texto antes da busca por áreas em balanço, e a tela parava durante a conversão. Agora ele é enviado em formato binário.
- O cálculo dos suportes automáticos e dos contraventamentos ficou mais rápido em modelos com muitos pontos de contato. Os suportes gerados são os mesmos.
- Se um dos processos da busca por ilhas falhar, a busca termina com erro em vez de ficar esperando para sempre. Em modelos muito grandes, a busca usa menos processos ao mesmo tempo para não esgotar a memória.

## [0.7.17] - 2026-12-18

### Todas as plataformas

- O comando **Importar malha** no menu usa o seletor nativo no desktop para abrir STLs grandes diretamente do disco.
- A importação ignora a classificação automática de malhas muito grandes quando o reparo automático está desativado, evitando a cópia integral dos triângulos para essa análise.
- Inclui a correção de memória na prévia de STL e o nome Rambutan Slicer nos avisos e logs da 0.7.16.

## [0.7.16] - 2026-12-18

### Todas as plataformas

- A importação de malhas com mais de um milhão de triângulos na prévia deixa de calcular o sombreamento de oclusão ambiente. Isso reduz o uso de memória ao abrir STLs grandes.
- O aviso de travamento, os logs e as mensagens do aplicativo passam a usar o nome Rambutan Slicer. A tela Sobre aponta para os créditos na documentação.

## [0.7.15] - 2026-12-17

### Windows

Build x64 recompilada e verificada com as correções desta versão.

### Linux

Build pelo GitHub Actions.

### macOS

Build pelo GitHub Actions.

### Todas as plataformas

- Corrigidos o nome acessível da barra de etapas e o aviso exibido durante o fatiamento.
- Atualizados os rótulos e as dicas da barra de etapas em português.
- Corrigidos os testes de referência para a geração de suportes com e sem grade.
- Ajustados os workflows do GitHub Actions para a branch Rambutan e a verificação de importação.
- Corrigida a localização dos artefatos Rust ao usar um diretório de build externo.

As notas seguem sempre a mesma ordem de prioridade: **Windows** primeiro,
depois **Linux** e por último **macOS**. O que vale para todas as plataformas
vem em "Todas as plataformas", depois das três. Uma plataforma sem mudanças
nesta versão aparece com "Nada específico nesta versão".

## [0.7.14] - 2026-11-30

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

Interface mais legível em telas grandes e trilhos laterais redesenhados:

- A escala automática da interface passa a acompanhar o tamanho da tela: parte do tamanho de referência em 1080p e cresce até 135% em 4K, em vez de encolher abaixo de 1440p. A conta usa o lado menor da tela, então monitores ultrawide continuam compactos. A opção de escala nas configurações continua multiplicando esse valor.
- O trilho do fluxo de trabalho (Preparar, Suportes, Exportar, Impressão) ficou mais largo, com ícones e nomes em tamanho maior, um ícone novo para Suportes e uma barra de destaque na etapa atual. O selo com o número da etapa e o título "Workflow" saíram.
- Os botões do trilho de ferramentas ficaram mais largos, com ícones mais escuros quando inativos e dicas maiores. Os dois trilhos mostram um contorno visível ao navegar pelo teclado.
- Em telas com menos de 760 px de altura, os dois trilhos ficam mais compactos.

## [0.7.13] - 2026-11-29

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

Correções nos suportes treliçados dos presets **Sculpture Lattice** e **Fine Lattice** em relação à 0.7.12:

- Os postes sobem na vertical a partir da plataforma. A haste reta inclinada até 30° da peça até a plataforma, com troncos vizinhos inclinados juntos em cortina, deixou de existir.
- Quando a descida vertical de um ponto bate na peça ou em outra haste, o poste sobe na vertical por fora do obstáculo e dobra logo além da borda dele, seguindo a 45° até o ponto com a parte inclinada passando por cima do obstáculo. As duas partes são conferidas contra a peça e contra as hastes já colocadas.
- O contraventamento entre postes vizinhos acompanha a dobra: segue em zigue-zague no trecho vertical e continua na parte inclinada, sempre a 45° em relação à haste, nos trechos em que um contraventamento cabe.
- Um braço lateral longo e isolado, sem vizinho para travar, pode ganhar uma haste auxiliar com pé próprio na plataforma, que se une a ele perto da ponta e é travada a ele por contraventamento abaixo e acima da dobra, quando há espaço livre ao lado.
- Pontos próximos entre si podem compartilhar ramificações curtas na ponta de um poste. O limite de ligações por poste segue a opção **Branches per Column** do preset (padrão 12), e não mais um máximo fixo de três. Depois da terceira ligação, um poste só recebe pontos da grade que estejam bem perto da sua ponta; os mais afastados ganham poste próprio.
- O modo grade continua desligado nas treliças e o contraventamento automático avulso continua usando o preset ativo.
- Os testes automáticos conferem a geometria gerada (postes, dobras, contraventamentos e ramificações); a resistência da estrutura não foi comprovada por impressões de teste. Confira a revisão de impressão e o volume de suportes antes de imprimir.

## [0.7.12] - 2026-11-29

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

> A geometria descrita nos dois primeiros itens (hastes inclinadas até 30° em cortina e no máximo três dedos por poste) foi substituída na 0.7.13 e não descreve mais o comportamento atual.

- Os presets **Sculpture Lattice** e **Fine Lattice** passam a montar uma gaiola de suportes: onde um ponto não tem descida vertical livre, o tronco vira uma haste reta inclinada até 30° até a plataforma, e os troncos vizinhos se inclinam juntos, formando cortinas.
- Nas treliças, cada contato regular vira um poste, e cada par de postes é travado por uma treliça contínua em zigue-zague: cada contraventamento começa onde o anterior terminou, sempre a 45° em relação ao tronco. Pontos flutuantes (ilhas pequenas e isoladas) ficam pendurados no poste mais próximo como dedos curtos, no máximo três por poste, dentro do ângulo de ramificação configurado.
- As treliças ignoram o modo grade, que antes reduzia a estrutura a poucas árvores com pouca travação, e o contraventamento automático avulso usa o preset ativo.
- Nenhum contraventamento atravessa outra haste e as hastes inclinadas não se cruzam entre si.
- As treliças usam mais resina que antes: confira o volume de suportes antes de imprimir.

## [0.7.11] - 2026-11-29

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

- O contraventamento automático passa a travar a parte inclinada dos troncos, inclusive a inclinação perto da ponta, que antes ficava sem nenhuma ligação. Na parte inclinada, o ângulo do contraventamento é medido em relação à haste: num tronco a 45°, um contraventamento fica a 0° e outro a 90°, formando a treliça.
- Nenhum contraventamento gerado atravessa mais a haste de outro suporte. A verificação é feita em 3D contra todas as hastes do modelo, e não só contra as do mesmo grupo.
- Num tronco inclinado próximo de 45°, alguns contraventamentos ficam quase horizontais e funcionam como ponte entre dois troncos. Confira a revisão de impressão antes de imprimir.

## [0.7.10] - 2026-11-28

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

- Corrige as falhas de tronco nos presets **Sculpture Lattice** e **Fine Lattice**. O cone de contato usa o mesmo comprimento dos outros presets e o corpo acompanha a haste. Os presets mantêm o diâmetro, a penetração e a esfera de contato próprios. Em faces íngremes, os suportes voltam a descer até a plataforma em vez de se apoiarem no próprio modelo, e lajes e nervuras estreitas voltam à cobertura do preset padrão.
- Ao trocar um preset em treliça por Filigree, Weave, Buttress ou Hollow Core, a raft volta aos valores que tinha antes da treliça. Campos alterados à mão enquanto a treliça estava ativa são mantidos.

## [0.7.9] - 2026-11-27

### Todas as plataformas

- Corrige ligacoes diagonais entre hastes de alturas diferentes. Nos presets Sculpture Lattice e Fine Lattice, tenta alturas alternativas quando os niveis padrao nao deixam ligar um par de hastes.

## [0.7.8] - 2026-11-27

### Todas as plataformas

- Sculpture Lattice usa raft de 0,40 mm com furos de 12 lados, 2 mm de diâmetro e passo de 3 mm. Fine Lattice mantém a raft de 0,50 mm. O padrão hexagonal permanece disponível.

## [0.7.7] - 2026-11-27

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

- Corrige o fatiamento 3DAA dos suportes existentes: a penetração do perfil passa a ser usada somente para os novos contatos que a definem explicitamente ou para contatos esféricos.
- Inclui a comparação de suportes na navegação da documentação e corrige as referências a arquivos de build locais.
- Inclui os novos presets e os padrões de raft da 0.7.6.

## [0.7.6] - 2026-11-27

### Windows

- Gera instaladores EXE e MSI para Windows x64.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

- Adiciona os presets **Sculpture Lattice** e **Fine Lattice** ao seletor de suportes automáticos. Os perfis funcionam com os modelos selecionados e ajustam a densidade, as pontas dos troncos e a treliça lateral.
- Adiciona dois padrões de raft perfurada com fileiras alternadas e permite ajustar o padrão nas configurações da raft. Os novos presets aplicam uma base de 0,50 mm à cena.
- Ajusta a geometria da ponta esférica na visualização e no fatiamento.
- A primeira publicação após a 0.7.2 também inclui as mudanças locais das versões 0.7.3 a 0.7.5, documentadas abaixo.

## [0.7.5] - 2026-11-27

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

- A seleção e o arrastar-e-soltar de STL, OBJ e 3MF usam o carregador nativo por caminho e deixam de copiar o arquivo completo para o WebView.
- O painel de suportes automáticos passa a rolar dentro da área visível, mantendo o cabeçalho acessível em janelas menores.

## [0.7.4] - 2026-11-27

### Windows

- Corrige o travamento ao importar STL grande: a prévia reduzida não é classificada novamente no WebView.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

Nada específico nesta versão.

## [0.7.3] - 2026-11-27

### Windows

Nada específico nesta versão.

### Linux

Nada específico nesta versão.

### macOS

Nada específico nesta versão.

### Todas as plataformas

**Suportes e raft**

- Os quatro presets automáticos receberam nomes próprios: Filigree, Weave, Buttress e Hollow Core. IDs e parâmetros foram mantidos para compatibilidade com configurações existentes.
- O raft sólido ganhou alívio circular configurável, com distância mínima entre aberturas e afastamento das raízes dos suportes. O recurso começa desligado; o modo de linhas não é alterado.
- A sincronização de versão agora atualiza o pacote Rambutan-Slicer pelo nome atual no Cargo.lock.

## [0.7.2] - 2026-11-27

### Windows

Nada específico nesta versão. A correção está em Todas as plataformas.

### Linux

Nada específico nesta versão. O Flatpak recebe as mudanças de Todas as plataformas.

### macOS

Nada específico nesta versão. O DMG recebe as mudanças de Todas as plataformas.

### Todas as plataformas

**Correções**

- **Treliça lateral dos suportes:** reduz conexões repetidas, impede diagonais que saltam células e alterna a orientação dentro de cada célula para não formar X sobre X.
- **Reforços verticais:** mantém a densidade de contatos calibrada para cobertura; a redução atua nas travessas laterais redundantes.
- **Preview técnico:** inclui vistas lateral e em perspectiva geradas pela geometria do algoritmo.

## [0.7.1] - 2026-11-26

### Windows

**Correções**

- **Instalador:** a tela do Microsoft Visual C++ e as mensagens dela diziam "DragonFruit". Agora dizem "Rambutan Slicer" e aparecem em português no Windows em português. As telas do instalador também ficaram em português.
- **Reinício no instalador:** quando o Visual C++ novo já está no disco, o instalador continua sem pedir para reiniciar. Só pede quando um arquivo em uso ficou para ser trocado.

### Linux

Nada específico nesta versão. O Flatpak recebe as mudanças de todas as plataformas abaixo.

### macOS

Nada específico nesta versão. O DMG recebe as mudanças de todas as plataformas abaixo.

### Todas as plataformas

**Novidades**

- **Etapas na lateral esquerda:** Preparar, Suporte, Exportar e Impressão saem do centro da barra do topo e passam para uma barra vertical à esquerda. A barra de ferramentas vertical, os painéis e o cartão de estatísticas do modelo abrem espaço para ela.
- **Paleta de comandos:** o menu do Rambutan Slicer virou uma paleta pesquisável com os arquivos recentes. Abre pelo botão do menu ou com Ctrl+K (Cmd+K no Mac).
- **Treliça lateral na diagonal:** a treliça automática agora também liga suportes vizinhos na diagonal da grade, deixando o conjunto mais rígido.

**Correções**

- **Painel de Slicing:** o painel agora rola quando não cabe na tela, e o botão de fatiar fica sempre visível no rodapé.
- **Nomes no app:** o tipo de arquivo VOXL e a mensagem de STL grande demais não falam mais em DragonFruit.

## [0.7.0] - 2026-11-26

### Windows

**Novidades**

- **Windows 32 bits e versões sem instalador:** além do instalador x64, a release traz instalador x86, executável avulso e versão portable (zip) para x64 e x86. Só o instalador x64 foi testado.

**Correções**

- **Build x86:** a biblioteca manifold passa a ser compilada para Win32 com o runtime estático, e a verificação dos pacotes do Windows aceita o Universal CRT.

### Linux

- A release e o README avisam que a versão Linux ainda não foi testada.

### macOS

- A release e o README avisam que a versão macOS só é compilada e nunca foi testada num Mac.

### Todas as plataformas

**Novidades**

- **Doações por Pix:** a tela Sobre e o menu do app têm a opção "Apoiar o Rambutan" com a chave Pix. O README e o botão Sponsor do GitHub também.
- **Importação STEP mais segura:** a conversão de arquivos STEP/STP tem tempo limite e se recupera de travamentos do importador, em vez de congelar o app.
- **HALOT-MAGE:** perfis salvos que ainda exportavam CTB passam automaticamente para CXDLPv4, o formato que a impressora lê.
- **Avisos de licença:** as builds levam a licença AGPL e os avisos de terceiros, e os plugins derivados do DragonFruit dizem que são forks.

**Correções**

- **Menu de reparo:** Remesh e Shrink-Wrap voltaram para o submenu Reparar do editor.
- **Relatórios de importação da release:** cada plataforma publica o seu relatório com nome próprio, sem um sobrescrever o outro.
- **Marca:** o app deixou de apresentar a marca DragonFruit como se fosse do Rambutan Slicer.

**Por dentro**

- O `page.tsx` do editor, o gerenciador de cena e o `SceneCanvas` foram divididos em hooks e módulos menores, e o `main.rs` do Tauri em módulos (backup, autosave, ilhas, arquivos, integrações, logs, diálogos). O comportamento não muda.
- O CI roda os testes do motor de fatiamento em Rust e do crate `src-tauri`, e o workflow de testes ficou verde.

## [0.6.0] - 2026-11-24

### Windows

**Correções**

- **Runtime da Microsoft:** a versão fixada do Visual C++ passa a ser a 14.52.37029.0, e a verificação do pacote do Windows lê o nome do executável do `Cargo.toml`.

### Linux

**Novidades**

- **Flatpak** com nome e ID próprios do Rambutan Slicer.

### macOS

**Correções**

- **Assinatura:** o time da Apple e a identidade de assinatura vêm dos secrets do repositório. Sem eles, o build do macOS sai com assinatura ad-hoc.

### Todas as plataformas

**Novidades**

- **Importação STEP/STP:** arquivos CAD são convertidos em malha por um importador OCCT em WebAssembly.
- **Diagnóstico de importação:** falhas de importação ficam registradas com a etapa em que aconteceram e podem ser salvas em um relatório.
- **Edição do CTB depois de fatiar:** os pixels de uma camada podem ser editados na prévia de impressão e gravados de volta no CTB, e ilhas sem suporte podem ser procuradas ou removidas em todas as camadas.
- **Revisão final antes de exportar:** ilhas, regiões flutuantes, colisões e furos de drenagem são verificados antes de imprimir.
- **Gravação:** relevo em alto-relevo, relevo a partir de imagem e reposicionamento na superfície do modelo.
- **Visual:** oclusão ambiente mais forte por padrão, cor base na prévia de impressão e logo colorido do Rambutan na mesa.
- Guia de preparação, escolha de superfície para gravação e volume do sólido, com ajustes nos suportes automáticos, travamentos, colisões e esvaziamento.

**Correções**

- **Perfis de impressora:** tamanhos de tela corrigidos com base nos presets do ChiTuBox (Photon M3 Premium, LD-002R, LD-002H, Halot One Pro, Halot Ray, Halot Mage / Mage Pro, Photon Mono M7 / M7 Pro / M7 Max, Mars 5, LD-006). Antes, algumas peças saíam maiores que o modelo.
- **HALOT-MAGE:** passa a exportar CXDLPv4 em vez de CTB, que a impressora não reconhecia. HALOT-MAGE PRO e MAGE S 14K agora fatiam.
- **Regras CTB de vários parâmetros** passam a valer para a exposição das camadas normais.
- **Escala de cinza e preenchimento por modelo** ficam dentro do próprio modelo em todos os modos de anti-aliasing.
- **Links externos** são validados antes de abrir no navegador.
- **Clone recursivo:** o submódulo do plugin UniFormation usa URL absoluta e volta a baixar.
