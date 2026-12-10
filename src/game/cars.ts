export type CarId = "porsche" | "gr86" | "audi" | "challenger";

export interface CarCatalogEntry {
  id: CarId;
  name: string;
  year: string;
  modelUrl: string;
  drivetrain: string;
  power: string;
  topSpeed: string;
  rotationY: number;
}

export const CAR_CATALOG: readonly CarCatalogEntry[] = [
  {
    id: "porsche",
    name: "Carrera 4S",
    year: "Porsche",
    modelUrl: "/models/porsche-911.glb",
    drivetrain: "AWD",
    power: "443 HP",
    topSpeed: "191 MPH",
    rotationY: 0,
  },
  {
    id: "gr86",
    name: "GR86",
    year: "2023 Toyota",
    modelUrl: "/2023_toyota_gr86_xeno-v1.glb",
    drivetrain: "RWD",
    power: "228 HP",
    topSpeed: "140 MPH",
    rotationY: 0,
  },
  {
    id: "audi",
    name: "Q5 45 TFSI",
    year: "2023 Audi",
    modelUrl: "/2023_audi_q5_45_tfsi_quattro-v1.glb",
    drivetrain: "QUATTRO",
    power: "261 HP",
    topSpeed: "130 MPH",
    rotationY: 0,
  },
  {
    id: "challenger",
    name: "SRT Hellcat",
    year: "2015 Dodge",
    modelUrl: "/2015_dodge_challenger_srt_hellcat_lbworks-v1.glb",
    drivetrain: "RWD",
    power: "707 HP",
    topSpeed: "199 MPH",
    rotationY: 0,
  },
];

export function getCarCatalogEntry(id: CarId): CarCatalogEntry {
  return CAR_CATALOG.find((car) => car.id === id) ?? CAR_CATALOG[0]!;
}
