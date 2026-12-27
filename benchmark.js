import {
  TOPICOS_6_ANO,
  PESOS_PADRAO,
  emparelharGuloso,
  emparelharGlobal
} from "./engine.js";
import { criarServidor } from "./server.js";

function criarGerador(semente = 42) {
  let s = semente >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function escolherSubconjunto(rand, lista, qtd) {
  const copia = [...lista];
  const saida = [];
  for (let i = 0; i < qtd && copia.length; i++) {
    const idx = Math.floor(rand() * copia.length);
    saida.push(copia.splice(idx, 1)[0]);
  }
  return saida;
}

function calcularIndiceJain(cargas) {
  if (!cargas.length) return 1;
  const soma = cargas.reduce((a, b) => a + b, 0);
  const somaQuad = cargas.reduce((a, b) => a + b * b, 0);
  if (somaQuad === 0) return 1;
  return (soma * soma) / (cargas.length * somaQuad);
}

async function testeConcorrencia50() {
  const { server, db } = criarServidor(":memory:");
  db.prepare(`
    INSERT INTO mentores (id, nome, topicos_json, slots_json, horas_experiencia, active_pairs, max_pairs)
    VALUES ('m-alvo', 'Mentor Alvo', ?, ?, 6, 0, 3)
  `).run(
    JSON.stringify(["Frações e decimais", "Scratch", "Desafios Bebras"]),
    JSON.stringify(["quarta-16h"])
  );

  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/reivindicar`;

  const promessas = Array.from({ length: 50 }, (_, i) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mentorId: "m-alvo",
        aprendizId: `aprendiz-${i}`,
        slot: "quarta-16h",
        pedidoId: `pedido-${i}`
      })
    }).then((r) => r.status)
  );

  const codigos = await Promise.all(promessas);
  const aceites = codigos.filter((c) => c === 200).length;
  const rejeitados = codigos.filter((c) => c === 409).length;
  const linha = db
    .prepare("SELECT active_pairs, max_pairs FROM mentores WHERE id = 'm-alvo'")
    .get();

  server.close();
  console.log("Teste de 50 pedidos simultâneos:", {
    aceites,
    rejeitados,
    activePairsFinal: linha.active_pairs,
    maxPairs: linha.max_pairs,
    semDoubleBooking: aceites === 3 && rejeitados === 47 && linha.active_pairs === 3
  });
}

function simular1000Semanas() {
  const rand = criarGerador(2026);
  const slotsSemana = ["seg-16h", "qua-16h", "sex-15h"];

  const acum = {
    guloso: { pesoTotal: 0, pares: 0, jain: 0 },
    global: { pesoTotal: 0, pares: 0, jain: 0 },
    globalJusto: { pesoTotal: 0, pares: 0, jain: 0 }
  };

  for (let semana = 0; semana < 1000; semana++) {
    const baseMentores = Array.from({ length: 6 }, (_, i) => ({
      id: `m${i}`,
      topicos: escolherSubconjunto(rand, TOPICOS_6_ANO, 4),
      slots: escolherSubconjunto(rand, slotsSemana, 2),
      horasExperiencia: Math.floor(rand() * 15),
      activePairs: 0,
      maxPairs: 3
    }));

    const pedidos = Array.from({ length: 12 }, (_, i) => ({
      id: `p-${semana}-${i}`,
      aprendizId: `a${i}`,
      topicos: escolherSubconjunto(rand, TOPICOS_6_ANO, 2),
      slotsDesejados: escolherSubconjunto(rand, slotsSemana, 2)
    }));

    const modos = [
      ["guloso", () => emparelharGuloso(baseMentores, pedidos, PESOS_PADRAO)],
      ["global", () => emparelharGlobal(baseMentores, pedidos, PESOS_PADRAO, null)],
      ["globalJusto", () => emparelharGlobal(baseMentores, pedidos, PESOS_PADRAO, 2)]
    ];

    for (const [nome, correr] of modos) {
      const pares = correr();
      const cargas = new Map(baseMentores.map((m) => [m.id, 0]));
      let somaPeso = 0;
      for (const par of pares) {
        somaPeso += par.peso;
        cargas.set(par.mentorId, cargas.get(par.mentorId) + 1);
      }
      acum[nome].pesoTotal += somaPeso;
      acum[nome].pares += pares.length;
      acum[nome].jain += calcularIndiceJain([...cargas.values()]);
    }
  }

  console.log("Simulação de 1 000 semanas (média por semana):");
  for (const [nome, d] of Object.entries(acum)) {
    console.log({
      estrategia: nome,
      paresMedios: Number((d.pares / 1000).toFixed(2)),
      pesoMedio: Number((d.pesoTotal / 1000).toFixed(2)),
      justicaJain: Number((d.jain / 1000).toFixed(3))
    });
  }
}

await testeConcorrencia50();
simular1000Semanas();
