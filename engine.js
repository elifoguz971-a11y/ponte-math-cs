export const TOPICOS_6_ANO = [
  "Potências",
  "Frações e decimais",
  "Proporcionalidade direta",
  "Percentagens",
  "Áreas e perímetros",
  "Volumes",
  "Ângulos e triângulos",
  "Dados",
  "Scratch",
  "Algoritmos e fluxogramas",
  "Lógica (se/então)",
  "Desafios Bebras"
];

export const PESOS_PADRAO = {
  versao: "v1-inicial",
  wTopico: 3.0,
  wExperiencia: 1.5,
  wEquilibrio: 1.2,
  maxPorMentorNaRonda: 2
};

export function experienciaDecrescente(horas) {
  const h = Math.max(0, Number(horas) || 0);
  return h / (h + 3);
}

export function sobreposicaoTopicos(topicosMentor, topicosAprendiz) {
  if (!topicosAprendiz.length) return 0;
  const conjuntoMentor = new Set(topicosMentor);
  let emComum = 0;
  for (const t of topicosAprendiz) {
    if (conjuntoMentor.has(t)) emComum += 1;
  }
  return emComum / topicosAprendiz.length;
}

export function calcularPesoPar(mentor, pedido, pesos = PESOS_PADRAO) {
  const overlap = sobreposicaoTopicos(mentor.topicos, pedido.topicos);
  if (overlap === 0) return -1;

  const vagasLivres = mentor.maxPairs - mentor.activePairs;
  if (vagasLivres <= 0) return -1;

  const slotsEmComum = pedido.slotsDesejados.filter((s) => mentor.slots.includes(s));
  if (slotsEmComum.length === 0) return -1;

  const exp = experienciaDecrescente(mentor.horasExperiencia);
  const equilibrio = vagasLivres / mentor.maxPairs;

  return (
    pesos.wTopico * overlap +
    pesos.wExperiencia * exp +
    pesos.wEquilibrio * equilibrio
  );
}

// Algoritmo Húngaro (Kuhn-Munkres) para maximização em matriz retangular (linhas <= colunas)
function hungaroMaximizar(matrizPesos) {
  const n = matrizPesos.length;
  const m = matrizPesos[0].length;
  const u = new Array(n + 1).fill(0);
  const v = new Array(m + 1).fill(0);
  const p = new Array(m + 1).fill(0);
  const way = new Array(m + 1).fill(0);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(m + 1).fill(Infinity);
    const used = new Array(m + 1).fill(false);

    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;

      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const custo = -matrizPesos[i0 - 1][j - 1];
        const cur = custo - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }

      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const atribuicao = new Array(n).fill(-1);
  for (let j = 1; j <= m; j++) {
    if (p[j] > 0) atribuicao[p[j] - 1] = j - 1;
  }
  return atribuicao;
}

export function expandirVagasMentores(mentores, limiteJustica = null) {
  const vagas = [];
  for (const mentor of mentores) {
    const livres = Math.max(0, mentor.maxPairs - mentor.activePairs);
    const qtd = limiteJustica === null ? livres : Math.min(livres, limiteJustica);
    for (let k = 0; k < qtd; k++) {
      vagas.push({ mentor, indiceVaga: k });
    }
  }
  return vagas;
}

export function emparelharGlobal(mentores, pedidos, pesos = PESOS_PADRAO, limiteJustica = null) {
  if (!pedidos.length) return [];
  const vagas = expandirVagasMentores(mentores, limiteJustica);
  if (!vagas.length) return [];

  const nPed = pedidos.length;
  const nVag = vagas.length;
  const PENALIDADE_SEM_PAR = 0;
  const totalCols = Math.max(nVag, nPed);

  const matriz = Array.from({ length: nPed }, (_, i) =>
    Array.from({ length: totalCols }, (_, j) => {
      if (j >= nVag) return PENALIDADE_SEM_PAR;
      const w = calcularPesoPar(vagas[j].mentor, pedidos[i], pesos);
      return w > 0 ? w : PENALIDADE_SEM_PAR;
    })
  );

  const escolha = hungaroMaximizar(matriz);
  const pares = [];

  for (let i = 0; i < nPed; i++) {
    const j = escolha[i];
    if (j < 0 || j >= nVag) continue;
    const mentor = vagas[j].mentor;
    const peso = calcularPesoPar(mentor, pedidos[i], pesos);
    if (peso <= 0) continue;

    const slot = pedidos[i].slotsDesejados.find((s) => mentor.slots.includes(s));
    pares.push({
      pedidoId: pedidos[i].id,
      aprendizId: pedidos[i].aprendizId,
      mentorId: mentor.id,
      slot,
      peso
    });
  }

  return pares;
}

export function emparelharGuloso(mentores, pedidos, pesos = PESOS_PADRAO) {
  const copias = mentores.map((m) => ({ ...m }));
  const pares = [];

  for (const pedido of pedidos) {
    let melhor = null;
    for (const mentor of copias) {
      const peso = calcularPesoPar(mentor, pedido, pesos);
      if (peso > 0 && (!melhor || peso > melhor.peso)) {
        melhor = { mentor, peso };
      }
    }
    if (!melhor) continue;

    melhor.mentor.activePairs += 1;
    const slot = pedido.slotsDesejados.find((s) => melhor.mentor.slots.includes(s));
    pares.push({
      pedidoId: pedido.id,
      aprendizId: pedido.aprendizId,
      mentorId: melhor.mentor.id,
      slot,
      peso: melhor.peso
    });
  }

  return pares;
}
