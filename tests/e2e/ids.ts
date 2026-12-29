const id = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`

/** Identifiants fixes du jeu de données de test. */
export const IDS = {
  user: id('101'), otherUser: id('102'), waiterUser: id('103'), disabledUser: id('104'),
  restaurant: id('201'), otherRestaurant: id('202'),
  profile: id('301'), otherProfile: id('302'), waiterProfile: id('303'), disabledProfile: id('304'),
  mains: id('401'), drinks: id('402'), otherCategory: id('403'),
  rice: id('501'), juice: id('502'), tea: id('503'),
  table: id('601'),
}
